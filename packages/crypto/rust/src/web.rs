//! Penghubung ke JavaScript. Teksnya lewat memori bersama, karena WebAssembly hanya mengenal angka.

use zeroize::Zeroize;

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
    let answer = answer.into_bytes().into_boxed_slice();
    let length = answer.len();
    let start = Box::into_raw(answer).cast::<u8>() as usize;
    (start as u64) << 32 | length as u64
}
