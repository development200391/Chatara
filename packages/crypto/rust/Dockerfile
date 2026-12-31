# Membuat pustaka enkripsi untuk web dan Android, dari folder utama: pnpm crypto:build
# Alat dan versinya dikunci, jadi hasilnya selalu sama persis dan bisa dicek ulang oleh CI.
FROM rust:1.101.0-slim-trixie AS tools

ADD --checksum=sha256:dfb20d396df28ca02a8c708314b814a4d961dc9074f9a161932746f815aa552f https://dl.google.com/android/repository/android-ndk-r28c-linux.zip /ndk.zip
RUN apt-get update \
  && apt-get install --yes --no-install-recommends unzip \
  && unzip -q /ndk.zip "android-ndk-r28c/toolchains/*" -d /opt \
  && rm /ndk.zip
ENV PATH="/opt/android-ndk-r28c/toolchains/llvm/prebuilt/linux-x86_64/bin:$PATH"

# Android 7.0 (API 24), yang paling lama didukung Expo.
ENV CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER=aarch64-linux-android24-clang
ENV CARGO_TARGET_ARMV7_LINUX_ANDROIDEABI_LINKER=armv7a-linux-androideabi24-clang
ENV CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER=x86_64-linux-android24-clang

WORKDIR /crypto
COPY rust-toolchain.toml .
RUN rustup show active-toolchain || rustup toolchain install

FROM tools AS build
COPY . .
RUN cargo build --release --locked \
  --target wasm32-unknown-unknown \
  --target aarch64-linux-android \
  --target armv7-linux-androideabi \
  --target x86_64-linux-android
# Disamakan dengan yang tercatat di Git, karena beda izin juga dihitung sebagai perubahan.
RUN chmod 644 target/*/release/chatara_crypto.wasm target/*/release/libchatara_crypto.so

FROM scratch
COPY --from=build /crypto/target/wasm32-unknown-unknown/release/chatara_crypto.wasm /packages/crypto/lib/crypto.wasm
COPY --from=build /crypto/target/aarch64-linux-android/release/libchatara_crypto.so /apps/mobile/modules/crypto/android/src/main/jniLibs/arm64-v8a/
COPY --from=build /crypto/target/armv7-linux-androideabi/release/libchatara_crypto.so /apps/mobile/modules/crypto/android/src/main/jniLibs/armeabi-v7a/
COPY --from=build /crypto/target/x86_64-linux-android/release/libchatara_crypto.so /apps/mobile/modules/crypto/android/src/main/jniLibs/x86_64/
