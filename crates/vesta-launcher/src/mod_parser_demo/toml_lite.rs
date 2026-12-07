//! DEMO (VES-242): a lenient TOML subset reader for `mods.toml` / `neoforge.mods.toml`, into
//! serde_json values. No `toml` crate is a direct dependency and the demo may not add one.
//! Covers tables, array tables, dotted and quoted keys, basic/literal/multi-line strings,
//! numbers, booleans, arrays and inline tables. Dates and other rarities come back as strings.

use serde_json::{Map, Value};

struct Cursor<'a> {
    chars: Vec<char>,
    at: usize,
    _text: &'a str,
}

impl Cursor<'_> {
    fn peek(&self) -> Option<char> {
        self.chars.get(self.at).copied()
    }
    fn peek_n(&self, n: usize) -> Option<char> {
        self.chars.get(self.at + n).copied()
    }
    fn starts(&self, s: &str) -> bool {
        s.chars().enumerate().all(|(i, c)| self.peek_n(i) == Some(c))
    }
    /// Spaces, tabs and comments; with `newlines`, line breaks too.
    fn skip(&mut self, newlines: bool) {
        while let Some(c) = self.peek() {
            if c == ' ' || c == '\t' || (newlines && (c == '\n' || c == '\r')) {
                self.at += 1;
            } else if c == '#' {
                while self.peek().is_some_and(|c| c != '\n') {
                    self.at += 1;
                }
            } else {
                break;
            }
        }
    }
    fn skip_line(&mut self) {
        while self.peek().is_some_and(|c| c != '\n') {
            self.at += 1;
        }
    }
}

pub fn parse(text: &str) -> Result<Value, String> {
    let mut cur = Cursor { chars: text.trim_start_matches('\u{feff}').chars().collect(), at: 0, _text: text };
    let mut root = Map::new();
    // Path of the current table; `true` at the end when it is the last element of an array table.
    let mut current: Vec<String> = Vec::new();
    let mut line = 1;
    loop {
        cur.skip(true);
        let Some(c) = cur.peek() else { break };
        line = 1 + cur.chars[..cur.at].iter().filter(|c| **c == '\n').count();
        if c == '[' {
            let array = cur.peek_n(1) == Some('[');
            cur.at += if array { 2 } else { 1 };
            let keys = parse_key(&mut cur).map_err(|e| format!("line {line}: {e}"))?;
            cur.skip(false);
            if !cur.starts(if array { "]]" } else { "]" }) {
                return Err(format!("line {line}: unclosed table header"));
            }
            cur.at += if array { 2 } else { 1 };
            if array {
                let parent = walk(&mut root, &keys[..keys.len() - 1]);
                let list = parent.entry(keys.last().unwrap().clone()).or_insert_with(|| Value::Array(vec![]));
                if let Value::Array(items) = list {
                    items.push(Value::Object(Map::new()));
                } else {
                    *list = Value::Array(vec![Value::Object(Map::new())]);
                }
            } else {
                walk(&mut root, &keys);
            }
            current = keys;
            cur.skip_line();
            continue;
        }
        let keys = parse_key(&mut cur).map_err(|e| format!("line {line}: {e}"))?;
        cur.skip(false);
        if cur.peek() != Some('=') {
            // Not a key/value line: skip it rather than failing the whole file.
            cur.skip_line();
            continue;
        }
        cur.at += 1;
        cur.skip(false);
        let value = parse_value(&mut cur).map_err(|e| format!("line {line}: {e}"))?;
        let table = walk(&mut root, &current);
        let target = walk(table, &keys[..keys.len() - 1]);
        target.insert(keys.last().unwrap().clone(), value);
        cur.skip(false);
        cur.skip_line();
    }
    let _ = line;
    Ok(Value::Object(root))
}

/// Descends into (creating) nested tables; an array table resolves to its last element.
fn walk<'a>(mut table: &'a mut Map<String, Value>, keys: &[String]) -> &'a mut Map<String, Value> {
    for key in keys {
        let next = table.entry(key.clone()).or_insert_with(|| Value::Object(Map::new()));
        if let Value::Array(items) = next {
            if !matches!(items.last(), Some(Value::Object(_))) {
                items.push(Value::Object(Map::new()));
            }
        } else if !next.is_object() {
            *next = Value::Object(Map::new());
        }
        table = match next {
            Value::Array(items) => items.last_mut().and_then(Value::as_object_mut).expect("pushed"),
            Value::Object(map) => map,
            _ => unreachable!(),
        };
    }
    table
}

fn parse_key(cur: &mut Cursor) -> Result<Vec<String>, String> {
    let mut keys = Vec::new();
    loop {
        cur.skip(false);
        let key = match cur.peek() {
            Some('"') | Some('\'') => match parse_value(cur)? {
                Value::String(s) => s,
                _ => return Err("bad quoted key".into()),
            },
            _ => {
                let start = cur.at;
                while cur.peek().is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '-') {
                    cur.at += 1;
                }
                if start == cur.at {
                    return Err(format!("expected a key, found {:?}", cur.peek()));
                }
                cur.chars[start..cur.at].iter().collect()
            }
        };
        keys.push(key);
        cur.skip(false);
        if cur.peek() == Some('.') {
            cur.at += 1;
        } else {
            return Ok(keys);
        }
    }
}

fn parse_value(cur: &mut Cursor) -> Result<Value, String> {
    match cur.peek() {
        Some('"') if cur.starts("\"\"\"") => {
            cur.at += 3;
            if cur.peek() == Some('\r') { cur.at += 1; }
            if cur.peek() == Some('\n') { cur.at += 1; }
            let mut out = String::new();
            while !cur.starts("\"\"\"") {
                let c = cur.peek().ok_or("unclosed multi-line string")?;
                cur.at += 1;
                if c == '\\' {
                    // Line-ending backslash trims the newline and leading whitespace.
                    if matches!(cur.peek(), Some('\n') | Some('\r')) {
                        cur.skip(true);
                        continue;
                    }
                    out.push(escape(cur)?);
                } else {
                    out.push(c);
                }
            }
            cur.at += 3;
            Ok(Value::String(out))
        }
        Some('\'') if cur.starts("'''") => {
            cur.at += 3;
            if cur.peek() == Some('\r') { cur.at += 1; }
            if cur.peek() == Some('\n') { cur.at += 1; }
            let start = cur.at;
            while !cur.starts("'''") {
                cur.peek().ok_or("unclosed multi-line string")?;
                cur.at += 1;
            }
            let s: String = cur.chars[start..cur.at].iter().collect();
            cur.at += 3;
            Ok(Value::String(s))
        }
        Some('"') => {
            cur.at += 1;
            let mut out = String::new();
            loop {
                let c = cur.peek().ok_or("unclosed string")?;
                cur.at += 1;
                match c {
                    '"' => break,
                    '\\' => out.push(escape(cur)?),
                    '\n' => return Err("newline in string".into()),
                    c => out.push(c),
                }
            }
            Ok(Value::String(out))
        }
        Some('\'') => {
            cur.at += 1;
            let start = cur.at;
            while cur.peek().is_some_and(|c| c != '\'' && c != '\n') {
                cur.at += 1;
            }
            if cur.peek() != Some('\'') {
                return Err("unclosed literal string".into());
            }
            let s: String = cur.chars[start..cur.at].iter().collect();
            cur.at += 1;
            Ok(Value::String(s))
        }
        Some('[') => {
            cur.at += 1;
            let mut items = Vec::new();
            loop {
                cur.skip(true);
                match cur.peek() {
                    Some(']') => { cur.at += 1; break; }
                    Some(',') => { cur.at += 1; }
                    None => return Err("unclosed array".into()),
                    _ => items.push(parse_value(cur)?),
                }
            }
            Ok(Value::Array(items))
        }
        Some('{') => {
            cur.at += 1;
            let mut map = Map::new();
            loop {
                cur.skip(false);
                match cur.peek() {
                    Some('}') => { cur.at += 1; break; }
                    Some(',') => { cur.at += 1; }
                    None | Some('\n') => return Err("unclosed inline table".into()),
                    _ => {
                        let keys = parse_key(cur)?;
                        cur.skip(false);
                        if cur.peek() != Some('=') {
                            return Err("expected = in inline table".into());
                        }
                        cur.at += 1;
                        cur.skip(false);
                        let value = parse_value(cur)?;
                        walk(&mut map, &keys[..keys.len() - 1]).insert(keys.last().unwrap().clone(), value);
                    }
                }
            }
            Ok(Value::Object(map))
        }
        Some(_) => {
            let start = cur.at;
            while cur.peek().is_some_and(|c| !matches!(c, ',' | ']' | '}' | '\n' | '\r' | '#')) {
                cur.at += 1;
            }
            let raw: String = cur.chars[start..cur.at].iter().collect::<String>().trim().to_string();
            Ok(match raw.as_str() {
                "true" => Value::Bool(true),
                "false" => Value::Bool(false),
                _ => {
                    let plain = raw.replace('_', "");
                    if let Ok(n) = plain.parse::<i64>() {
                        Value::from(n)
                    } else if let Ok(n) = plain.parse::<f64>() {
                        Value::from(n)
                    } else {
                        Value::String(raw)
                    }
                }
            })
        }
        None => Err("missing value".into()),
    }
}

fn escape(cur: &mut Cursor) -> Result<char, String> {
    let c = cur.peek().ok_or("bad escape")?;
    cur.at += 1;
    Ok(match c {
        'n' => '\n',
        't' => '\t',
        'r' => '\r',
        'b' => '\u{8}',
        'f' => '\u{c}',
        'u' | 'U' => {
            let len = if c == 'u' { 4 } else { 8 };
            let hex: String = cur.chars.get(cur.at..cur.at + len).ok_or("bad unicode escape")?.iter().collect();
            cur.at += len;
            u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32).unwrap_or('\u{fffd}')
        }
        other => other,
    })
}
