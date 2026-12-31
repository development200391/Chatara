//! Penghubung ke JavaScript. Teksnya lewat memori bersama, karena WebAssembly hanya mengenal angka.

use zeroize::Zeroize;

use crate::files::{Direction, FileCipher};

#[link(wasm_import_module = "chatara")]
unsafe extern "C" {
    /// Mengisi memori dengan angka acak dari browser.
    fn random(start: *mut u8, length: usize);
}

#[unsafe(no_mangle)]
unsafe extern "Rust" fn __getrandom_v03_custom(
    start: *mut u8,
    length: usize,
) -> Result<(), getrandom::Error> {
    unsafe { random(start, length) };
    Ok(())
}

/// Menyediakan tempat untuk ditulisi JavaScript.
#[unsafe(no_mangle)]
extern "C" fn allocate(length: usize) -> *mut u8 {
    Box::into_raw(vec![0_u8; length].into_boxed_slice()).cast()
}

/// Mengosongkan lalu mengembalikan tempat dari `allocate` atau `run`.
#[unsafe(no_mangle)]
unsafe extern "C" fn release(start: *mut u8, length: usize) {
    let mut bytes = unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(start, length)) };
    bytes.zeroize();
}

/// Hasilnya alamat jawabannya di 32 bit atas, dan panjangnya di 32 bit bawah.
#[unsafe(no_mangle)]
unsafe extern "C" fn run(start: *const u8, length: usize) -> u64 {
    let request = unsafe { std::slice::from_raw_parts(start, length) };
    let answer = crate::run(std::str::from_utf8(request).unwrap_or_default());
    into_answer(answer.into_bytes())
}

/// `key` 32 byte. Hasilnya dipakai di `file_push`, lalu dibuang oleh `file_finish`.
#[unsafe(no_mangle)]
unsafe extern "C" fn file_start(key: *const [u8; 32], is_sealing: bool) -> *mut FileCipher {
    let direction = if is_sealing { Direction::Seal } else { Direction::Open };
    Box::into_raw(Box::new(FileCipher::new(unsafe { &*key }, direction)))
}

/// Beberapa potongan sekaligus. Hasilnya seperti `run`, atau 0 kalau isinya tidak asli.
#[unsafe(no_mangle)]
unsafe extern "C" fn file_push(
    cipher: *mut FileCipher,
    start: *const u8,
    length: usize,
    is_last: bool,
) -> u64 {
    let (cipher, input) = unsafe { (&mut *cipher, std::slice::from_raw_parts(start, length)) };
    let mut rest = input;
    let mut output = Vec::with_capacity(length + length / 1024 + 16);
    // Selalu ada satu potongan, juga untuk file kosong.
    loop {
        let (chunk, next) = rest.split_at(rest.len().min(cipher.chunk_size()));
        let mut chunk = chunk.to_vec();
        if cipher.push(&mut chunk, is_last && next.is_empty()).is_none() {
            return 0;
        }
        output.append(&mut chunk);
        if next.is_empty() {
            return into_answer(output);
        }
        rest = next;
    }
}

/// Menulis sidik jarinya ke `digest`, 32 byte.
#[unsafe(no_mangle)]
unsafe extern "C" fn file_finish(cipher: *mut FileCipher, digest: *mut [u8; 32]) {
    unsafe { *digest = Box::from_raw(cipher).digest() };
}

fn into_answer(bytes: Vec<u8>) -> u64 {
    let bytes = bytes.into_boxed_slice();
    let length = bytes.len();
    let start = Box::into_raw(bytes).cast::<u8>() as usize;
    (start as u64) << 32 | length as u64
}
