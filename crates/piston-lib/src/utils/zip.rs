use std::io::{Read, Seek};
use zip::read::{ArchiveOffset, Config};
use zip::{result::ZipResult, ZipArchive};

/// Open a ZIP package whose offsets start at byte zero.
/// A fixed offset avoids the ZIP64 offset search in GHSA-w972-8m6f-772m.
pub fn open_unprefixed_zip<R: Read + Seek>(reader: R) -> ZipResult<ZipArchive<R>> {
    ZipArchive::with_config(
        Config {
            archive_offset: ArchiveOffset::Known(0),
        },
        reader,
    )
}
