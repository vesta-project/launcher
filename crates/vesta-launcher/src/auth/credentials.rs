//! Profile-scoped storage for Microsoft and Minecraft account credentials.
use ring::{
    aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN},
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{path::Path, sync::Mutex};
use zeroize::{Zeroize, Zeroizing};

const VERSION: u8 = 1;
const KEY_BYTES: usize = 32;
static KEY_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Tokens {
    pub(super) access: Option<String>,
    pub(super) refresh: Option<String>,
}

impl Drop for Tokens {
    fn drop(&mut self) {
        self.access.zeroize();
        self.refresh.zeroize();
    }
}

pub(super) enum CredentialError {
    Missing,
    Unavailable,
    Invalid,
}

pub(super) struct CredentialKey(LessSafeKey);

impl CredentialKey {
    pub(super) fn load(profile: &Path, create: bool) -> Result<Self, CredentialError> {
        // keyring's default on unsupported platforms is a process-local mock.
        if !cfg!(any(
            target_os = "windows",
            target_os = "macos",
            target_os = "linux"
        )) {
            return Err(CredentialError::Unavailable);
        }
        let _guard = KEY_LOCK.lock().map_err(|_| CredentialError::Unavailable)?;
        let entry = profile_entry(profile)?;
        let key = match entry.get_secret() {
            Ok(key) => Zeroizing::new(key),
            Err(keyring::Error::NoEntry) if create => {
                let mut key = Zeroizing::new(vec![0; KEY_BYTES]);
                SystemRandom::new()
                    .fill(&mut key)
                    .map_err(|_| CredentialError::Unavailable)?;
                entry
                    .set_secret(&key)
                    .map_err(|_| CredentialError::Unavailable)?;
                let stored = Zeroizing::new(
                    entry
                        .get_secret()
                        .map_err(|_| CredentialError::Unavailable)?,
                );
                if stored.as_slice() != key.as_slice() {
                    return Err(CredentialError::Unavailable);
                }
                stored
            }
            Err(keyring::Error::NoEntry) => return Err(CredentialError::Missing),
            Err(_) => return Err(CredentialError::Unavailable),
        };
        Self::new(&key)
    }

    pub(super) fn new(key: &[u8]) -> Result<Self, CredentialError> {
        UnboundKey::new(&AES_256_GCM, key)
            .map(LessSafeKey::new)
            .map(Self)
            .map_err(|_| CredentialError::Invalid)
    }

    pub(super) fn seal(&self, uuid: &str, tokens: &Tokens) -> Result<Vec<u8>, CredentialError> {
        let mut nonce = [0; NONCE_LEN];
        SystemRandom::new()
            .fill(&mut nonce)
            .map_err(|_| CredentialError::Unavailable)?;
        let mut body =
            Zeroizing::new(serde_json::to_vec(tokens).map_err(|_| CredentialError::Invalid)?);
        self.0
            .seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), aad(uuid), &mut *body)
            .map_err(|_| CredentialError::Invalid)?;
        let mut blob = Vec::with_capacity(1 + NONCE_LEN + body.len());
        blob.push(VERSION);
        blob.extend_from_slice(&nonce);
        blob.extend_from_slice(&body);
        Ok(blob)
    }

    pub(super) fn open(&self, uuid: &str, blob: &[u8]) -> Result<Tokens, CredentialError> {
        let (format, body) = blob
            .split_at_checked(1 + NONCE_LEN)
            .ok_or(CredentialError::Invalid)?;
        if format[0] != VERSION {
            return Err(CredentialError::Invalid);
        }
        let nonce =
            Nonce::try_assume_unique_for_key(&format[1..]).map_err(|_| CredentialError::Invalid)?;
        let mut body = Zeroizing::new(body.to_vec());
        let clear = self
            .0
            .open_in_place(nonce, aad(uuid), &mut body)
            .map_err(|_| CredentialError::Invalid)?;
        serde_json::from_slice(clear).map_err(|_| CredentialError::Invalid)
    }
}

fn profile_entry(profile: &Path) -> Result<keyring::Entry, CredentialError> {
    let profile = profile
        .canonicalize()
        .map_err(|_| CredentialError::Unavailable)?;
    let service = format!(
        "Vesta.MinecraftAccount.{}",
        hex::encode(Sha256::digest(profile.as_os_str().as_encoded_bytes()))
    );
    keyring::Entry::new(&service, "token-encryption").map_err(|_| CredentialError::Unavailable)
}

fn aad(uuid: &str) -> Aad<String> {
    Aad::from(format!(
        "Vesta.MinecraftAccount.v{VERSION}.{}",
        uuid.replace('-', "")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "uses a synthetic entry in the native OS credential store"]
    fn native_vault_reloads_a_key_for_an_isolated_profile() {
        struct EntryCleanup(keyring::Entry);
        impl Drop for EntryCleanup {
            fn drop(&mut self) {
                let _ = self.0.delete_credential();
            }
        }

        let profile = tempfile::tempdir().unwrap();
        let _cleanup = EntryCleanup(profile_entry(profile.path()).ok().unwrap());
        assert!(matches!(
            CredentialKey::load(profile.path(), false),
            Err(CredentialError::Missing)
        ));
        let key = CredentialKey::load(profile.path(), true).ok().unwrap();
        let tokens = Tokens {
            access: Some("native-vault-fixture".to_owned()),
            refresh: None,
        };
        let blob = key.seal("fixture-account", &tokens).ok().unwrap();
        let reloaded = CredentialKey::load(profile.path(), false).ok().unwrap();
        assert_eq!(
            reloaded.open("fixture-account", &blob).ok().unwrap().access,
            tokens.access
        );
    }

    #[test]
    fn tokens_round_trip_and_are_bound_to_the_account_and_key() {
        let key = CredentialKey::new(&[3; KEY_BYTES]).ok().unwrap();
        let other = CredentialKey::new(&[4; KEY_BYTES]).ok().unwrap();
        let tokens = Tokens {
            access: Some("fixture-minecraft-token".into()),
            refresh: Some("fixture-microsoft-token".into()),
        };
        let blob = key.seal("user-a", &tokens).ok().unwrap();
        let decoded = key.open("usera", &blob).ok().unwrap();
        assert_eq!(decoded.access, tokens.access);
        assert_eq!(decoded.refresh, tokens.refresh);
        assert_ne!(blob, key.seal("user-a", &tokens).ok().unwrap());
        assert!(key.open("user-b", &blob).is_err());
        assert!(other.open("user-a", &blob).is_err());

        let mut damaged = blob;
        damaged[NONCE_LEN + 1] ^= 1;
        assert!(key.open("user-a", &damaged).is_err());
        damaged[0] = 0;
        assert!(key.open("user-a", &damaged).is_err());
        assert!(key.open("user-a", &[]).is_err());
    }
}
