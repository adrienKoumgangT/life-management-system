//! Cryptographic helpers. Written for the RustCrypto "0.11 generation":
//! argon2 0.6, aes-gcm 0.11, sha2 0.11, sha1 0.11, hmac 0.13, rand 0.10, base64 0.23.
use crate::{AppError, Result};
use aes_gcm::{
    aead::{consts::U12, Aead, KeyInit},
    Aes256Gcm, Key, Nonce,
};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use rand::Rng; // rand 0.10: the core trait (fill_bytes) is `Rng`; the old extension trait is `RngExt`
use sha2::{Digest, Sha256};

/// Cryptographically secure random bytes (rand's thread-local CSPRNG, seeded from the OS).
pub fn random_bytes(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    rand::rng().fill_bytes(&mut b);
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
/// password-hash 0.6 draws the 16-byte salt itself (no `SaltString`, no `OsRng`).
/// The PHC output (`$argon2id$v=19$...`) is unchanged, so hashes stored by the previous version still verify.
pub fn hash_password(password: &str) -> Result<String> {
    let hash: PasswordHash = Argon2::default()
        .hash_password(password.as_bytes())
        .map_err(|e| AppError::internal(format!("password hash: {e}")))?;
    Ok(hash.to_string())
}

/// Verifies against a PHC string; anything that is not a valid hash simply fails.
pub fn verify_password(hash: &str, password: &str) -> bool {
    Argon2::default().verify_password(password.as_bytes(), hash).is_ok()
}

/// AES-256-GCM for secrets stored in the database (TOTP seeds). Output: 12-byte nonce || ciphertext.
/// The stored format is identical to the aes-gcm 0.10 build, so existing TOTP seeds stay readable.
pub struct Cipher(Aes256Gcm);

impl Cipher {
    pub fn from_base64_key(key: &str) -> anyhow::Result<Self> {
        let raw = STANDARD.decode(key.trim())?;
        // `Key::from_slice` is deprecated in aes-gcm 0.11; the TryFrom conversion also checks the length.
        let key = Key::<Aes256Gcm>::try_from(raw.as_slice())
            .map_err(|_| anyhow::anyhow!("APP_ENCRYPTION_KEY must be 32 bytes, base64 encoded"))?;
        Ok(Self(Aes256Gcm::new(&key)))
    }

    pub fn encrypt(&self, plaintext: &[u8]) -> Result<Vec<u8>> {
        // aes-gcm 0.11: `Nonce<U12>` is a 12-byte array (it is generic over the SIZE, not over the cipher).
        // A fresh random 96-bit nonce per message, from the same CSPRNG as everything else here.
        let nonce = Nonce::<U12>::try_from(random_bytes(12).as_slice()).map_err(|_| AppError::internal("nonce length"))?;
        let ct = self.0.encrypt(&nonce, plaintext).map_err(|_| AppError::internal("encrypt failed"))?;
        let mut out = Vec::with_capacity(12 + ct.len());
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&ct);
        Ok(out)
    }

    pub fn decrypt(&self, data: &[u8]) -> Result<Vec<u8>> {
        if data.len() < 13 {
            return Err(AppError::internal("ciphertext too short"));
        }
        let (nonce, ct) = data.split_at(12);
        let nonce = Nonce::<U12>::try_from(nonce).map_err(|_| AppError::internal("bad nonce length"))?;
        self.0.decrypt(&nonce, ct).map_err(|_| AppError::internal("decrypt failed"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_roundtrip() {
        let h = hash_password("correct horse battery staple").unwrap();
        assert!(h.starts_with("$argon2id$"));
        assert!(verify_password(&h, "correct horse battery staple"));
        assert!(!verify_password(&h, "wrong"));
        assert!(!verify_password("not a phc string", "x"));
    }

    #[test]
    fn cipher_roundtrip_and_tamper() {
        let key = STANDARD.encode([7u8; 32]);
        let c = Cipher::from_base64_key(&key).unwrap();
        let ct = c.encrypt(b"seed").unwrap();
        assert_eq!(c.decrypt(&ct).unwrap(), b"seed");
        let mut bad = ct.clone();
        *bad.last_mut().unwrap() ^= 1;
        assert!(c.decrypt(&bad).is_err());
        assert!(Cipher::from_base64_key(&STANDARD.encode([1u8; 16])).is_err());
    }

    #[test]
    fn sha256_known_answer() {
        // FIPS 180: SHA-256("abc")
        let h = sha256(b"abc");
        assert_eq!(h[0], 0xba);
        assert_eq!(h[31], 0xad);
        assert_eq!(h.len(), 32);
    }

    #[test]
    fn random_values_differ() {
        assert_ne!(random_bytes(32), random_bytes(32));
        assert_eq!(random_token(32).len(), 43);
    }
}
