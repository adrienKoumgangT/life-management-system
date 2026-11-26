//! The only place that talks SQL. It can express exactly two statement shapes:
//!   SELECT * FROM api.<function>($1, $2, ...)   and   CALL api.<procedure>($1, $2, ...)
//! Everything else is impossible by construction (and forbidden by database privileges).
use crate::Result;
use sqlx::{postgres::{PgPoolOptions, PgRow}, Encode, FromRow, PgPool, Postgres, QueryBuilder, Type};

#[derive(Clone)]
pub struct Db(PgPool);

impl Db {
    pub async fn connect(url: &str, max_connections: u32) -> Result<Self> {
        let pool = PgPoolOptions::new().max_connections(max_connections).connect(url).await?;
        Ok(Self(pool))
    }
    /// Read or write that returns data: `SELECT * FROM api.name(...)`.
    pub fn function<'q>(&self, name: &'static str) -> Call<'q> {
        Call::new(self.0.clone(), name, "SELECT * FROM ")
    }
    /// Write-only action: `CALL api.name(...)`.
    pub fn procedure<'q>(&self, name: &'static str) -> Call<'q> {
        Call::new(self.0.clone(), name, "CALL ")
    }
}

pub struct Call<'q> {
    pool: PgPool,
    qb: QueryBuilder<'q, Postgres>,
    args: usize,
}

impl<'q> Call<'q> {
    fn new(pool: PgPool, name: &'static str, verb: &str) -> Self {
        debug_assert!(name.starts_with("api."), "only api.* routines may be called");
        let mut qb = QueryBuilder::new(verb);
        qb.push(name).push("(");
        Self { pool, qb, args: 0 }
    }

    pub fn arg<T>(mut self, value: T) -> Self
    where
        T: 'q + Encode<'q, Postgres> + Type<Postgres> + Send,
    {
        if self.args > 0 {
            self.qb.push(", ");
        }
        self.qb.push_bind(value);
        self.args += 1;
        self
    }

    /// All rows.
    pub async fn rows<T>(mut self) -> Result<Vec<T>>
    where
        T: for<'r> FromRow<'r, PgRow> + Send + Unpin,
    {
        self.qb.push(")");
        let pool = self.pool.clone();
        Ok(self.qb.build_query_as::<T>().fetch_all(&pool).await?)
    }

    /// Zero or one row.
    pub async fn opt<T>(mut self) -> Result<Option<T>>
    where
        T: for<'r> FromRow<'r, PgRow> + Send + Unpin,
    {
        self.qb.push(")");
        let pool = self.pool.clone();
        Ok(self.qb.build_query_as::<T>().fetch_optional(&pool).await?)
    }

    /// Exactly one row (errors if none).
    pub async fn one<T>(mut self) -> Result<T>
    where
        T: for<'r> FromRow<'r, PgRow> + Send + Unpin,
    {
        self.qb.push(")");
        let pool = self.pool.clone();
        Ok(self.qb.build_query_as::<T>().fetch_one(&pool).await?)
    }

    /// A function returning a single scalar (uuid, bool, int, text, ...).
    pub async fn scalar<T>(mut self) -> Result<T>
    where
        T: Send + Unpin,
        (T,): for<'r> FromRow<'r, PgRow>,
    {
        self.qb.push(")");
        let pool = self.pool.clone();
        Ok(self.qb.build_query_scalar::<T>().fetch_one(&pool).await?)
    }

    /// A function returning `SETOF scalar` or a scalar that may be NULL/absent.
    pub async fn scalars<T>(mut self) -> Result<Vec<T>>
    where
        T: Send + Unpin,
        (T,): for<'r> FromRow<'r, PgRow>,
    {
        self.qb.push(")");
        let pool = self.pool.clone();
        Ok(self.qb.build_query_scalar::<T>().fetch_all(&pool).await?)
    }

    /// Procedures (or functions whose result is ignored).
    pub async fn exec(mut self) -> Result<()> {
        self.qb.push(")");
        let pool = self.pool.clone();
        self.qb.build().execute(&pool).await?;
        Ok(())
    }
}
