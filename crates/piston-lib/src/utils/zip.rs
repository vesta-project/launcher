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

/// Total uncompressed size from the central directory.
/// `ZipArchive::decompressed_size` gives up on entries written with data descriptors
/// (streamed ZIPs, common for modpacks), but the central directory still records their sizes.
/// Readers still bound each entry while reading, so this is only an early refusal.
pub fn expanded_size<R: Read + Seek>(archive: &mut ZipArchive<R>) -> ZipResult<u128> {
    let mut total = 0u128;
    for index in 0..archive.len() {
        total += u128::from(archive.by_index_raw(index)?.size());
    }
    Ok(total)
}
