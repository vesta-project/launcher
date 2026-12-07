//! DEMO (VES-242): read-only jar access for the mod parser. A jar is a zip on disk or, for
//! jar-in-jar, a byte buffer read out of its parent. The parsed central directory is kept as a
//! template and cloned per read, so no file handle stays open between reads (Windows would
//! otherwise refuse to delete a mod the viewer has looked at).

use anyhow::{anyhow, bail, Result};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufReader, Cursor, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::SystemTime;

/// Largest single entry the parser reads (JSON, TOML, images, nested jars).
pub const MAX_ENTRY_BYTES: u64 = 64 * 1024 * 1024;
/// Largest JSON/TOML file the parser will look inside.
pub const MAX_TEXT_BYTES: u64 = 4 * 1024 * 1024;

pub enum JarReader {
    /// Opens on first use; clones start closed.
    File(Arc<PathBuf>, Option<BufReader<File>>),
    Memory(Cursor<Arc<[u8]>>),
}

impl Clone for JarReader {
    fn clone(&self) -> Self {
        match self {
            JarReader::File(path, _) => JarReader::File(path.clone(), None),
            JarReader::Memory(cursor) => JarReader::Memory(Cursor::new(cursor.get_ref().clone())),
        }
    }
}

impl JarReader {
    fn file(path: &Path, file: &mut Option<BufReader<File>>) -> std::io::Result<()> {
        if file.is_none() {
            *file = Some(BufReader::with_capacity(64 * 1024, File::open(path)?));
        }
        Ok(())
    }
}

impl Read for JarReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self {
            JarReader::File(path, file) => {
                Self::file(path, file)?;
                file.as_mut().expect("opened").read(buf)
            }
            JarReader::Memory(cursor) => cursor.read(buf),
        }
    }
}

impl Seek for JarReader {
    fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
        match self {
            JarReader::File(path, file) => {
                Self::file(path, file)?;
                file.as_mut().expect("opened").seek(pos)
            }
            JarReader::Memory(cursor) => cursor.seek(pos),
        }
    }
}

pub struct Jar {
    template: zip::ZipArchive<JarReader>,
    /// Path inside the jar -> (zip index, uncompressed size).
    pub files: HashMap<String, (usize, u64)>,
}

/// Parsed jars on disk keyed by path, checked against mtime and size. Instance scans reopen
/// the same few hundred jars; the client jar is shared by every view of an instance.
static JAR_CACHE: LazyLock<Mutex<HashMap<PathBuf, ((SystemTime, u64), Arc<Jar>)>>> = LazyLock::new(Default::default);
const JAR_CACHE_SIZE: usize = 1024;

pub fn stamp(path: &Path) -> Result<(SystemTime, u64)> {
    let meta = std::fs::metadata(path)?;
    Ok((meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), meta.len()))
}

impl Jar {
    pub fn open(path: &Path) -> Result<Arc<Jar>> {
        let stamp = stamp(path)?;
        if let Some((_, jar)) = JAR_CACHE.lock().ok().and_then(|c| c.get(path).filter(|(s, _)| *s == stamp).cloned()) {
            return Ok(jar);
        }
        let jar = Arc::new(Self::from_reader(JarReader::File(Arc::new(path.to_path_buf()), None))?);
        if let Ok(mut cache) = JAR_CACHE.lock() {
            if cache.len() >= JAR_CACHE_SIZE {
                cache.clear();
            }
            cache.insert(path.to_path_buf(), (stamp, jar.clone()));
        }
        Ok(jar)
    }

    pub fn from_bytes(bytes: Vec<u8>) -> Result<Jar> {
        Self::from_reader(JarReader::Memory(Cursor::new(Arc::from(bytes))))
    }

    fn from_reader(reader: JarReader) -> Result<Jar> {
        let mut archive = zip::ZipArchive::new(reader).map_err(|error| anyhow!("Not a readable jar: {error}"))?;
        let mut files = HashMap::with_capacity(archive.len());
        for index in 0..archive.len() {
            let Ok(entry) = archive.by_index_raw(index) else { continue };
            if entry.is_dir() {
                continue;
            }
            let Ok(name) = entry.name() else { continue };
            let Some(name) = crate::pack_viewer_demo::safe_relative(&name) else { continue };
            files.insert(name, (index, entry.size()));
        }
        // Drop the open handle: the template keeps only the parsed directory.
        let template = archive.clone();
        Ok(Jar { template, files })
    }

    pub fn contains(&self, path: &str) -> bool {
        self.files.contains_key(path)
    }

    pub fn paths(&self) -> impl Iterator<Item = &str> {
        self.files.keys().map(String::as_str)
    }

    /// A reader for several reads in a row (opens the file once).
    pub fn reader(&self) -> JarSession<'_> {
        JarSession { jar: self, archive: None }
    }

    pub fn read(&self, path: &str, cap: u64) -> Result<Vec<u8>> {
        self.reader().read(path, cap)
    }

    /// Parses many JSON files, in zip order, split across threads for big jars (each chunk
    /// opens its own reader). Results come back in the order given.
    pub fn json_many(&self, paths: &[String]) -> Vec<Result<serde_json::Value>> {
        use rayon::prelude::*;
        let mut order: Vec<usize> = (0..paths.len()).collect();
        order.sort_by_key(|i| self.files.get(&paths[*i]).map(|f| f.0).unwrap_or(usize::MAX));
        let chunk = if paths.len() > 2000 { 512 } else { paths.len().max(1) };
        let mut parsed: Vec<(usize, Result<serde_json::Value>)> = order
            .par_chunks(chunk)
            .flat_map_iter(|ids| {
                let mut reader = self.reader();
                ids.iter().map(|i| (*i, reader.json(&paths[*i]))).collect::<Vec<_>>()
            })
            .collect();
        parsed.sort_by_key(|(i, _)| *i);
        parsed.into_iter().map(|(_, r)| r).collect()
    }
}

pub struct JarSession<'a> {
    jar: &'a Jar,
    archive: Option<zip::ZipArchive<JarReader>>,
}

impl JarSession<'_> {
    pub fn read(&mut self, path: &str, cap: u64) -> Result<Vec<u8>> {
        let (index, size) = *self.jar.files.get(path).ok_or_else(|| anyhow!("No such file in jar: {path}"))?;
        if size > cap {
            bail!("{path} is {size} bytes, over the {cap} byte limit");
        }
        let archive = self.archive.get_or_insert_with(|| self.jar.template.clone());
        let entry = archive.by_index(index)?;
        let mut bytes = Vec::with_capacity(size as usize);
        // Header sizes can lie: never read more than cap + 1.
        entry.take(cap + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > cap {
            bail!("{path} is over the {cap} byte limit");
        }
        Ok(bytes)
    }

    pub fn text(&mut self, path: &str) -> Result<String> {
        let bytes = self.read(path, MAX_TEXT_BYTES)?;
        Ok(String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').to_string())
    }

    pub fn json(&mut self, path: &str) -> Result<serde_json::Value> {
        let text = self.text(path)?;
        lenient_json(&text)
    }
}

/// serde_json, retried without `//` comments and trailing commas (mods ship both; the game
/// itself reads JSON leniently through Gson).
pub fn lenient_json(text: &str) -> Result<serde_json::Value> {
    match serde_json::from_str(text) {
        Ok(value) => Ok(value),
        Err(first) => {
            let cleaned = strip_json_comments(text);
            serde_json::from_str(&cleaned).map_err(|_| anyhow!("{first}"))
        }
    }
}

fn strip_json_comments(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let chars: Vec<char> = text.chars().collect();
    let (mut i, mut in_string) = (0, false);
    while i < chars.len() {
        let c = chars[i];
        if in_string {
            // Raw line breaks and tabs inside strings: Fabric's own reader accepts them.
            match c {
                '\n' => out.push_str("\\n"),
                '\r' => {}
                '\t' => out.push_str("\\t"),
                _ => out.push(c),
            }
            if c == '\\' && i + 1 < chars.len() {
                out.push(chars[i + 1]);
                i += 1;
            } else if c == '"' {
                in_string = false;
            }
        } else if c == '"' {
            in_string = true;
            out.push(c);
        } else if c == '/' && chars.get(i + 1) == Some(&'/') {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
            continue;
        } else if c == '/' && chars.get(i + 1) == Some(&'*') {
            i += 2;
            while i + 1 < chars.len() && !(chars[i] == '*' && chars[i + 1] == '/') {
                i += 1;
            }
            i += 2;
            continue;
        } else if c == ',' {
            // Trailing comma before a closing bracket.
            let next = chars[i + 1..].iter().find(|c| !c.is_whitespace());
            if !matches!(next, Some('}') | Some(']')) {
                out.push(c);
            }
        } else {
            out.push(c);
        }
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    /// Repro: BHMenu 2.4.2's fabric.mod.json has raw line breaks inside its description.
    /// Fabric loads it; the demo reported the jar as having no Fabric metadata.
    #[test]
    fn raw_line_breaks_inside_strings_parse() {
        let text = "{\n  \"id\": \"bhmenu\",\n  \"description\": \"Line one\nLine two\",\n}";
        let value = super::lenient_json(text).expect("lenient parse");
        assert_eq!(value["id"], "bhmenu");
        assert_eq!(value["description"], "Line one\nLine two");
    }
}
