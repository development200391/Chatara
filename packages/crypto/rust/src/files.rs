//! Mengunci isi file. Dipotong-potong, supaya file besar tidak perlu dimuat sekaligus ke memori.

use std::{
    fs::File,
    io::{BufReader, BufWriter, Read, Write},
};

use chacha20poly1305::{
    XChaCha20Poly1305, XNonce,
    aead::{AeadInOut, KeyInit},
};
use sha2::{Digest, Sha256};

/// Isi setiap potongan sebelum dikunci. Setelah dikunci, bertambah 16 byte.
pub const CHUNK: usize = 64 * 1024;
const TAG: usize = 16;

#[derive(Clone, Copy, PartialEq)]
pub enum Direction {
    Seal,
    Open,
}

/// Kuncinya hanya dipakai untuk satu file, jadi nonce cukup nomor potongannya. Potongan terakhir
/// ditandai, supaya file yang terpotong ketahuan.
pub struct FileCipher {
    cipher: XChaCha20Poly1305,
    direction: Direction,
    index: u32,
    hash: Sha256,
}

impl FileCipher {
    pub fn new(key: &[u8; 32], direction: Direction) -> Self {
        let cipher = XChaCha20Poly1305::new(key.into());
        Self { cipher, direction, index: 0, hash: Sha256::new() }
    }

    /// Ukuran potongan yang harus diberikan ke `push`, selain yang terakhir.
    pub fn chunk_size(&self) -> usize {
        match self.direction {
            Direction::Seal => CHUNK,
            Direction::Open => CHUNK + TAG,
        }
    }

    /// Mengunci atau membuka satu potongan di tempat. `None` kalau isinya tidak asli.
    pub fn push(&mut self, chunk: &mut Vec<u8>, is_last: bool) -> Option<()> {
        let mut nonce = XNonce::default();
        nonce[19..23].copy_from_slice(&self.index.to_be_bytes());
        nonce[23] = u8::from(is_last);
        self.index = self.index.checked_add(1)?;
        match self.direction {
            Direction::Seal => {
                self.cipher.encrypt_in_place(&nonce, b"", chunk).ok()?;
                self.hash.update(&*chunk);
            }
            Direction::Open => {
                self.hash.update(&*chunk);
                self.cipher.decrypt_in_place(&nonce, b"", chunk).ok()?;
            }
        }
        Some(())
    }

    /// Sidik jari isi yang terkunci. Tanpa ini, pengirimnya sendiri masih bisa mengganti filenya.
    pub fn digest(self) -> [u8; 32] {
        self.hash.finalize().into()
    }
}

/// Memproses file di penyimpanan. `None` kalau gagal dibaca, gagal ditulis, atau tidak asli.
pub fn convert(
    source: &str,
    target: &str,
    key: &[u8; 32],
    direction: Direction,
) -> Option<[u8; 32]> {
    let mut cipher = FileCipher::new(key, direction);
    let mut source = BufReader::new(File::open(source).ok()?);
    let mut target = BufWriter::new(File::create(target).ok()?);
    let size = cipher.chunk_size() as u64;
    let mut read = || -> Option<Vec<u8>> {
        let mut chunk = Vec::with_capacity(CHUNK + TAG);
        source.by_ref().take(size).read_to_end(&mut chunk).ok()?;
        Some(chunk)
    };
    let mut chunk = read()?;
    loop {
        let next = read()?;
        cipher.push(&mut chunk, next.is_empty())?;
        target.write_all(&chunk).ok()?;
        if next.is_empty() {
            break;
        }
        chunk = next;
    }
    target.into_inner().ok()?.sync_all().ok()?;
    Some(cipher.digest())
}
