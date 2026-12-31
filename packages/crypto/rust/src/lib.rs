//! Enkripsi Chatara: pembungkus tipis untuk vodozemac.
//!
//! Hanya ada satu pintu masuk, `run`, yang menerima satu perintah dan menjawabnya, keduanya
//! JSON. Tidak ada yang diingat di sini. Kunci yang berubah dikembalikan, supaya pemanggilnya bisa
//! menyimpannya bersama pesannya dalam satu transaksi.

mod account;
mod commands;
mod files;
mod sealed;

#[cfg(target_os = "android")]
mod android;
#[cfg(target_arch = "wasm32")]
mod web;

pub use commands::run;
