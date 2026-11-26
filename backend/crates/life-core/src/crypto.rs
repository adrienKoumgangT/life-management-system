use crate::{AppError, Result};
use aes_gcm::{
    aead::{Aead, AeadCore, KeyInit, OsRng},
    Aes256Gcm, Nonce,
};
use argon2::{
    password_hash::{rand_core::OsRng as PhOsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use base64::{engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}, Engine};
use rand::RngCore;
use sha2::{Digest, Sha256};

pub fn random_bytes(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    rand::rngs::OsRng.fill_bytes(&mut b);
    b
}

/// URL-safe random string from `n` random bytes.
pub fn random_token(n: usize) -> String {
    URL_SAFE_NO_PAD.encode(random_bytes(n))
}

pub fn sha256(data: &[u8]) -> Vec<u8> {
    Sha256::digest(data).to_vec()
}

/// Argon2id with the crate defaults (m=19 MiB, t=2, p=1). CPU-heavy: call from `spawn_blocking`.
pub fn hash_password(password: &str) -> Result<String> {
    let salt = SaltString::generate(&mut PhOsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| AppError::internal(format!("password hash: {e}")))
}

pub fn verify_password(hash: &str, password: &str) -> bool {
    PasswordHash::new(hash)
        .map(|parsed| Argon2::default().verify_password(password.as_bytes(), &parsed).is_ok())
        .unwrap_or(false)
}

/// AES-256-GCM for secrets stored in the database (TOTP seeds). Output: 12-byte nonce || ciphertext.
pub struct Cipher(Aes256Gcm);

impl Cipher {
    pub fn from_base64_key(key: &str) -> anyhow::Result<Self> {
        let raw = STANDARD.decode(key.trim())?;
        anyhow::ensure!(raw.len() == 32, "APP_ENCRYPTION_KEY must be 32 bytes, base64 encoded");
        let cipher = Aes256Gcm::new_from_slice(&raw).map_err(|e| anyhow::anyhow!("{e}"))?;
        Ok(Self(cipher))
    }

    pub fn encrypt(&self, plaintext: &[u8]) -> Result<Vec<u8>> {
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let mut ct = self.0.encrypt(&nonce, plaintext).map_err(|_| AppError::internal("encrypt failed"))?;
        let mut out = nonce.to_vec();
        out.append(&mut ct);
        Ok(out)
    }

    pub fn decrypt(&self, data: &[u8]) -> Result<Vec<u8>> {
        if data.len() < 13 {
            return Err(AppError::internal("ciphertext too short"));
        }
        let (nonce, ct) = data.split_at(12);
        self.0.decrypt(Nonce::from_slice(nonce), ct).map_err(|_| AppError::internal("decrypt failed"))
    }
}
