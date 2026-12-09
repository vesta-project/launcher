use super::*;
use crate::{endpoint::Endpoint, host::VestaHost};
use hyper::{body::Bytes, service::service_fn, Body, Request, Response};
use serde_json::json;
use std::sync::atomic::{AtomicUsize, Ordering};

const WAIT: Duration = Duration::from_secs(10);

fn timing() -> Timing {
    Timing {
        idle: Duration::from_secs(3),
        backoff: Duration::from_millis(50),
        max_backoff: Duration::from_millis(200),
        reopen_jitter: Duration::from_millis(20),
        unsupported_retry: Duration::from_millis(100),
    }
}

/// What the fake Host saw on `GET /v1/events`.
#[derive(Default)]
struct Seen {
    /// (Last-Event-ID, Authorization) per open, in order.
    opens: StdMutex<Vec<(Option<String>, String)>>,
    /// Streams open right now, and the most ever open at once.
    open_now: AtomicUsize,
    open_max: AtomicUsize,
    /// Streams whose reader went away.
    closed: AtomicUsize,
    host_reads: AtomicUsize,
}

fn frame(id: &str, event: &str, data: Value) -> Bytes {
    Bytes::from(format!("id: {id}\nevent: {event}\ndata: {data}\n\n"))
}

/// A pinned TLS Host. Each `/v1/events` open is answered by `script(n)`, n from 0.
async fn host(
    capable: bool,
    script: fn(usize) -> Script,
) -> (Arc<HostSession>, Arc<Seen>, tokio::task::JoinHandle<()>) {
    let cert = rcgen::generate_simple_self_signed(vec!["localhost".into()]).unwrap();
    let pin = crate::trust::leaf_fingerprint(cert.cert.der());
    let tls = rustls::ServerConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_protocol_versions(&[&rustls::version::TLS13])
    .unwrap()
    .with_no_client_auth()
    .with_single_cert(
        vec![cert.cert.der().clone()],
        rustls::pki_types::PrivatePkcs8KeyDer::from(cert.key_pair.serialize_der()).into(),
    )
    .unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(tls));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap().to_string();
    let seen = Arc::new(Seen::default());
    let renewals = Arc::new(AtomicUsize::new(0));
    let state = seen.clone();
    let task = tokio::spawn(async move {
        loop {
            let (tcp, _) = listener.accept().await.unwrap();
            let (acceptor, seen, renewals) = (acceptor.clone(), state.clone(), renewals.clone());
            tokio::spawn(async move {
                let Ok(tls) = acceptor.accept(tcp).await else {
                    return;
                };
                let _ = hyper::server::conn::Http::new()
                    .serve_connection(
                        tls,
                        service_fn(move |req: Request<Body>| {
                            let (seen, renewals) = (seen.clone(), renewals.clone());
                            async move {
                                Ok::<_, std::convert::Infallible>(answer(
                                    req, capable, script, &seen, &renewals,
                                ))
                            }
                        }),
                    )
                    .await;
            });
        }
    });
    let host = VestaHost {
        id: "host".into(),
        name: "fixture".into(),
        fingerprint: pin,
        endpoints: vec![address.clone()],
        device_id: "device".into(),
        account_id: "account".into(),
        key_reference: "key".into(),
        auth_revision: "1".into(),
    };
    let session = HostSession::new(
        host,
        Arc::new(crate::auth::Ed25519Signer::from_seed([3; 32])),
        Endpoint::host(&address).unwrap(),
    );
    (session, seen, task)
}

enum Script {
    /// Status and JSON body, no stream.
    Refuse(u16, Value),
    /// Send these frames, then end cleanly.
    Frames(Vec<Bytes>),
    /// Send these frames, then break the connection.
    FramesThenBreak(Vec<Bytes>),
    /// Send these frames, then a keepalive every 100 ms until the reader leaves.
    FramesThenHold(Vec<Bytes>),
}

fn answer(
    req: Request<Body>,
    capable: bool,
    script: fn(usize) -> Script,
    seen: &Arc<Seen>,
    renewals: &AtomicUsize,
) -> Response<Body> {
    let json = |status: u16, value: Value| {
        let mut response = Response::new(Body::from(value.to_string()));
        *response.status_mut() = hyper::StatusCode::from_u16(status).unwrap();
        response
    };
    match req.uri().path() {
        "/v1/host/sessions/challenge" => json(
            200,
            json!({"challengeId":"c","nonce":"n","expiresAt":(chrono::Utc::now()+chrono::Duration::seconds(60)).to_rfc3339()}),
        ),
        "/v1/host/sessions" => {
            let n = renewals.fetch_add(1, Ordering::SeqCst);
            json(
                200,
                json!({"hostId":"host","deviceId":"device","accountId":"account","session":format!("token-{n}"),"expiresAt":(chrono::Utc::now()+chrono::Duration::minutes(15)).to_rfc3339()}),
            )
        }
        "/v1/host" => {
            seen.host_reads.fetch_add(1, Ordering::SeqCst);
            let capabilities = if capable {
                json!(["host-events-v1"])
            } else {
                json!([])
            };
            json(200, json!({"capabilities": capabilities}))
        }
        "/v1/events" => {
            assert_eq!(req.headers()["accept"], "text/event-stream");
            let last = req
                .headers()
                .get("last-event-id")
                .map(|v| v.to_str().unwrap().to_owned());
            let auth = req.headers()["authorization"].to_str().unwrap().to_owned();
            let n = {
                let mut opens = seen.opens.lock().unwrap();
                opens.push((last, auth));
                opens.len() - 1
            };
            let (frames, end) = match script(n) {
                Script::Refuse(status, body) => return json(status, body),
                Script::Frames(f) => (f, 0),
                Script::FramesThenBreak(f) => (f, 1),
                Script::FramesThenHold(f) => (f, 2),
            };
            let now = seen.open_now.fetch_add(1, Ordering::SeqCst) + 1;
            seen.open_max.fetch_max(now, Ordering::SeqCst);
            let (mut sender, body) = Body::channel();
            let seen = seen.clone();
            tokio::spawn(async move {
                let mut alive = true;
                for f in frames {
                    alive &= sender.send_data(f).await.is_ok();
                }
                match end {
                    1 => {
                        // Hyper has taken every earlier frame once this half frame is
                        // accepted, so the break never overtakes them.
                        let _ = sender.send_data(Bytes::from_static(b"event: half")).await;
                        let _ = sender.send_data(Bytes::from_static(b"\ndata: {")).await;
                        sender.abort();
                    }
                    2 => {
                        while alive {
                            tokio::time::sleep(Duration::from_millis(100)).await;
                            alive = sender
                                // Like the Host, a keepalive carries the latest cursor.
                                .send_data(frame("e.9", "keepalive", json!({})))
                                .await
                                .is_ok();
                        }
                        seen.closed.fetch_add(1, Ordering::SeqCst);
                    }
                    _ => drop(sender),
                }
                seen.open_now.fetch_sub(1, Ordering::SeqCst);
            });
            let mut response = Response::new(body);
            response
                .headers_mut()
                .insert("content-type", "text/event-stream".parse().unwrap());
            response
        }
        _ => json(404, json!({"error":{"code":"not_found"}})),
    }
}

async fn next(rx: &mut broadcast::Receiver<HostEvent>) -> HostEvent {
    tokio::time::timeout(WAIT, rx.recv())
        .await
        .unwrap()
        .unwrap()
}

async fn reach(health: &mut watch::Receiver<Health>, wanted: Health) {
    tokio::time::timeout(WAIT, health.wait_for(|h| *h == wanted))
        .await
        .unwrap_or_else(|_| panic!("health never reached {wanted:?}"))
        .unwrap();
}

#[tokio::test]
async fn one_stream_resumes_resets_and_reports_health_for_every_subscriber() {
    let _admission = crate::scheduler::ADMISSION_TEST_LOCK.lock().await;
    fn script(n: usize) -> Script {
        match n {
            // An expired token is renewed once and the open retried.
            0 => Script::Refuse(401, json!({"error":{"code":"unauthorized"}})),
            1 => Script::Frames(vec![
                frame("e.1", "ready", json!({"resumed": false})),
                frame(
                    "e.2",
                    "server.state",
                    json!({"serverId":"s1","state":"running"}),
                ),
            ]),
            2 => Script::FramesThenBreak(vec![
                frame("e.2", "ready", json!({"resumed": true})),
                frame("e.9", "reset", json!({"reason":"gap"})),
            ]),
            3 => Script::Refuse(503, json!({"error":{"code":"events_busy"}})),
            _ => Script::FramesThenHold(vec![frame("e.9", "ready", json!({"resumed": true}))]),
        }
    }
    let (session, seen, task) = host(true, script).await;
    let events = session.events_with(timing());
    assert!(
        Arc::ptr_eq(&events, &session.events()),
        "one controller per Host session"
    );
    let mut a = events.subscribe();
    let mut b = events.subscribe();
    let mut c = events.subscribe();

    for rx in [&mut a.events, &mut b.events] {
        let ready = next(rx).await;
        assert_eq!((ready.kind.as_str(), ready.id.as_str()), ("ready", "e.1"));
        assert_eq!(ready.data, json!({"resumed": false}));
        let state = next(rx).await;
        assert_eq!(state.kind, "server.state");
        assert_eq!(state.data["state"], "running");
        assert_eq!(next(rx).await.data, json!({"resumed": true}));
        let reset = next(rx).await;
        assert_eq!(
            (reset.kind.as_str(), reset.data["reason"].as_str()),
            ("reset", Some("gap"))
        );
        assert_eq!(next(rx).await.kind, "ready");
    }
    reach(&mut c.health, Health::Live).await;
    let mut kinds = Vec::new();
    while let Ok(event) = c.events.try_recv() {
        kinds.push(event.kind);
    }
    assert_eq!(kinds, ["ready", "server.state", "ready", "reset", "ready"]);
    assert!(
        !kinds.iter().any(|k| k == "keepalive"),
        "keepalives stay inside"
    );

    let opens = seen.opens.lock().unwrap().clone();
    let cursors: Vec<_> = opens.iter().map(|(last, _)| last.clone()).collect();
    assert_eq!(
        cursors,
        [
            None,
            None,
            Some("e.2".into()),
            Some("e.9".into()),
            Some("e.9".into())
        ]
    );
    assert_eq!(opens[0].1, "Bearer token-0");
    assert!(opens[1..].iter().all(|(_, auth)| auth == "Bearer token-1"));
    assert_eq!(
        seen.open_max.load(Ordering::SeqCst),
        1,
        "never two streams for one Host"
    );
    assert_eq!(
        seen.host_reads.load(Ordering::SeqCst),
        1,
        "capability read once"
    );

    // Everyone leaves: the stream closes on the next keepalive and the controller stops.
    drop((a, b, c));
    tokio::time::timeout(WAIT, async {
        while seen.closed.load(Ordering::SeqCst) == 0 || seen.open_now.load(Ordering::SeqCst) != 0 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("stream closed after the last subscriber left");
    assert_eq!(events.health(), Health::Connecting);

    // Coming back resumes from the last cursor.
    let mut again = events.subscribe();
    assert_eq!(next(&mut again.events).await.kind, "ready");
    assert_eq!(
        seen.opens.lock().unwrap().last().unwrap().0.as_deref(),
        Some("e.9")
    );
    assert_eq!(seen.open_max.load(Ordering::SeqCst), 1);
    drop(again);
    task.abort();
}

#[tokio::test]
async fn a_host_without_the_stream_reports_unsupported_and_is_never_opened() {
    let _admission = crate::scheduler::ADMISSION_TEST_LOCK.lock().await;
    fn script(_: usize) -> Script {
        Script::Refuse(404, json!({"error":{"code":"not_found"}}))
    }
    let (session, seen, task) = host(false, script).await;
    let events = session.events_with(timing());
    let mut subscription = events.subscribe();
    reach(&mut subscription.health, Health::Unsupported).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(seen.opens.lock().unwrap().is_empty());
    drop(subscription);
    task.abort();
}

#[tokio::test]
async fn a_refusing_host_is_down_and_retried_with_backoff() {
    let _admission = crate::scheduler::ADMISSION_TEST_LOCK.lock().await;
    fn script(_: usize) -> Script {
        Script::Refuse(503, json!({"error":{"code":"events_busy"}}))
    }
    let (session, seen, task) = host(true, script).await;
    let events = session.events_with(timing());
    let mut subscription = events.subscribe();
    reach(&mut subscription.health, Health::Down).await;
    tokio::time::timeout(WAIT, async {
        while seen.opens.lock().unwrap().len() < 3 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("retried");
    assert_eq!(events.health(), Health::Down);
    drop(subscription);
    task.abort();
}

#[tokio::test]
async fn a_host_that_closes_before_ready_is_down_not_a_tight_loop() {
    let _admission = crate::scheduler::ADMISSION_TEST_LOCK.lock().await;
    fn script(_: usize) -> Script {
        Script::Frames(vec![])
    }
    let (session, seen, task) = host(true, script).await;
    let events = session.events_with(timing());
    let mut subscription = events.subscribe();
    reach(&mut subscription.health, Health::Down).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    // Backoff 50, 100, 200 ms (+ up to half again): a handful, not hundreds.
    let opens = seen.opens.lock().unwrap().len();
    assert!((1..=6).contains(&opens), "{opens} opens");
    drop(subscription);
    task.abort();
}

#[test]
fn frames_parse_with_comments_crlf_and_split_reads() {
    let raw = b": hello\r\nid: x.1\r\nevent: operation.progress\r\ndata: {\"percent\":5}\r\n\r\nevent: keepalive\ndata: {}\n\n";
    let (content, total) = frame_end(raw).unwrap();
    let first = parse(&raw[..content]).unwrap();
    assert_eq!(
        first,
        HostEvent {
            kind: "operation.progress".into(),
            id: "x.1".into(),
            data: json!({"percent": 5})
        }
    );
    let rest = &raw[total..];
    let (content, total) = frame_end(rest).unwrap();
    assert_eq!(parse(&rest[..content]).unwrap().kind, "keepalive");
    assert_eq!(total, rest.len());
    assert!(frame_end(b"event: half\ndata: {").is_none());
    assert!(parse(b"event: bad\ndata: {not json").is_none());
}
