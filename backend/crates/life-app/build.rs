use zip as _; // not used here: the dependency only pins zip 2.2.x for utoipa-swagger-ui

fn main() {
    // Re-embed migrations when SQL files change.
    println!("cargo:rerun-if-changed=../../../db/migrations");
}
