//! RFC 6238 TOTP (SHA-1, 6 digits, 30 s), accepting one step of clock skew either way.
use hmac::{Hmac, KeyInit, Mac}; // hmac 0.13: `new_from_slice` now comes from KeyInit
use sha1::Sha1;

const STEP_SECS: u64 = 30;

fn code_at(secret: &[u8], counter: u64) -> String {
    let mut mac = <Hmac<Sha1> as KeyInit>::new_from_slice(secret).expect("HMAC accepts any key length");
    mac.update(&counter.to_be_bytes());
    let digest = mac.finalize().into_bytes();
    let h: &[u8] = &digest; // digest 0.11 returns a hybrid-array `Array`, which derefs to a slice
    let off = (h[19] & 0x0f) as usize;
    let bin = u32::from_be_bytes([h[off] & 0x7f, h[off + 1], h[off + 2], h[off + 3]]);
    format!("{:06}", bin % 1_000_000)
}

/// Returns the matching time step (for replay protection) or None.
pub fn verify(secret: &[u8], code: &str, now_unix: u64) -> Option<i64> {
    let current = (now_unix / STEP_SECS) as i64;
    [-1i64, 0, 1].into_iter().find_map(|d| {
        let step = current + d;
        (step >= 0 && constant_time_eq(code_at(secret, step as u64).as_bytes(), code.as_bytes())).then_some(step)
    })
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn new_secret() -> Vec<u8> {
    crate::crypto::random_bytes(20)
}

pub fn to_base32(secret: &[u8]) -> String {
    base32::encode(base32::Alphabet::Rfc4648 { padding: false }, secret)
}

pub fn otpauth_url(secret_b32: &str, account: &str, issuer: &str) -> String {
    format!(
        "otpauth://totp/{}:{}?secret={}&issuer={}&algorithm=SHA1&digits=6&period=30",
        pct(issuer), pct(account), secret_b32, pct(issuer)
    )
}

fn pct(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc6238_sha1_vector() {
        // RFC 6238 appendix B, secret "12345678901234567890", T=59 -> 94287082 (8 digits); last 6 = 287082
        let secret = b"12345678901234567890";
        assert_eq!(code_at(secret, 59 / 30), "287082");
        assert!(verify(secret, "287082", 59).is_some());
        assert!(verify(secret, "000000", 59).is_none());
    }
}
