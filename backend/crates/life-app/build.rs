fn main() {
    // Re-embed migrations when SQL files change.
    println!("cargo:rerun-if-changed=../../../db/migrations");
}
