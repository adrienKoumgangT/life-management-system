//! Categorisation rules. The first active rule (lowest priority number) whose conditions all hold wins.
//! Without a rule, the category used for the same merchant before (history) is suggested.
use life_core::AppError;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use utoipa::ToSchema;
use uuid::Uuid;

/// A JSON `null` where a list is expected (a cleared field) reads as an empty list.
fn null_default<'de, D, T>(d: D) -> Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Default + Deserialize<'de>,
{
    Ok(Option::<T>::deserialize(d)?.unwrap_or_default())
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema, PartialEq)]
#[serde(default)]
pub struct Conditions {
    /// Only for statements of this account.
    pub account_id: Option<Uuid>,
    /// The description must contain ALL of these words or phrases (case-insensitive).
    #[serde(deserialize_with = "null_default")]
    pub contains: Vec<String>,
    /// ...and ANY of these, when the list is not empty.
    #[serde(deserialize_with = "null_default")]
    pub contains_any: Vec<String>,
    /// A regular expression (case-insensitive) the description must match.
    pub regex: Option<String>,
    /// "in" (money received) or "out" (money spent).
    pub direction: Option<String>,
    /// Absolute amount bounds in minor units.
    pub amount_min_minor: Option<i64>,
    pub amount_max_minor: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema, PartialEq)]
#[serde(default)]
pub struct Actions {
    pub category_account_id: Option<Uuid>,
    pub payee_id: Option<Uuid>,
    pub contact_id: Option<Uuid>,
    #[serde(deserialize_with = "null_default")]
    pub tags: Vec<String>,
    /// Replaces the description of the created transaction (the original statement text is kept in its notes).
    pub description: Option<String>,
}

impl Conditions {
    pub fn validate(&self) -> Result<(), AppError> {
        let words = |v: &Vec<String>| v.iter().any(|s| !s.trim().is_empty());
        let has_regex = self.regex.as_deref().map(|r| !r.trim().is_empty()).unwrap_or(false);
        if !words(&self.contains) && !words(&self.contains_any) && !has_regex {
            return Err(AppError::BadRequest("a rule needs at least one text condition (contains, contains any, or regex)".into()));
        }
        if let Some(r) = self.regex.as_deref().filter(|r| !r.trim().is_empty()) {
            Regex::new(&format!("(?i){r}")).map_err(|e| AppError::BadRequest(format!("invalid regular expression: {e}")))?;
        }
        if let Some(d) = self.direction.as_deref() {
            if d != "in" && d != "out" {
                return Err(AppError::BadRequest("direction must be \"in\" or \"out\"".into()));
            }
        }
        if let (Some(lo), Some(hi)) = (self.amount_min_minor, self.amount_max_minor) {
            if lo > hi {
                return Err(AppError::BadRequest("the minimum amount is above the maximum".into()));
            }
        }
        Ok(())
    }
}

impl Actions {
    pub fn is_empty(&self) -> bool {
        self.category_account_id.is_none()
            && self.payee_id.is_none()
            && self.contact_id.is_none()
            && self.tags.is_empty()
            && self.description.as_deref().map(|d| d.trim().is_empty()).unwrap_or(true)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct Rule {
    pub id: Uuid,
    pub name: String,
    pub priority: i32,
    pub active: bool,
    pub conditions: Conditions,
    pub actions: Actions,
}

pub struct StatementRow<'a> {
    pub account_id: Uuid,
    pub description: &'a str,
    pub amount_minor: i64,
}

struct Compiled {
    rule: Rule,
    regex: Option<Regex>,
    contains: Vec<String>,
    contains_any: Vec<String>,
}

pub struct RuleSet(Vec<Compiled>);

impl RuleSet {
    /// Inactive rules and rules with an invalid regex are left out.
    pub fn new(mut rules: Vec<Rule>) -> Self {
        rules.sort_by_key(|r| r.priority);
        let lower = |v: &Vec<String>| v.iter().map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()).collect::<Vec<_>>();
        Self(
            rules
                .into_iter()
                .filter(|r| r.active)
                .filter_map(|rule| {
                    let regex = match rule.conditions.regex.as_deref().filter(|r| !r.trim().is_empty()) {
                        Some(r) => Some(Regex::new(&format!("(?i){r}")).ok()?),
                        None => None,
                    };
                    let (contains, contains_any) = (lower(&rule.conditions.contains), lower(&rule.conditions.contains_any));
                    Some(Compiled { rule, regex, contains, contains_any })
                })
                .collect(),
        )
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn find(&self, row: &StatementRow) -> Option<&Rule> {
        let text = row.description.to_lowercase();
        self.0.iter().find(|c| c.matches(row, &text)).map(|c| &c.rule)
    }
}

impl Compiled {
    fn matches(&self, row: &StatementRow, text: &str) -> bool {
        let c = &self.rule.conditions;
        if c.account_id.is_some_and(|a| a != row.account_id) {
            return false;
        }
        if !self.contains.iter().all(|w| text.contains(w.as_str())) {
            return false;
        }
        if !self.contains_any.is_empty() && !self.contains_any.iter().any(|w| text.contains(w.as_str())) {
            return false;
        }
        if self.regex.as_ref().is_some_and(|r| !r.is_match(row.description)) {
            return false;
        }
        match c.direction.as_deref() {
            Some("in") if row.amount_minor <= 0 => return false,
            Some("out") if row.amount_minor >= 0 => return false,
            _ => {}
        }
        let abs = row.amount_minor.unsigned_abs() as i128;
        if c.amount_min_minor.is_some_and(|m| abs < m as i128) || c.amount_max_minor.is_some_and(|m| abs > m as i128) {
            return false;
        }
        true
    }
}

/// What the importer proposes for a row. `source` is rule, history, none or (after the user edits it) manual.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
#[serde(default)]
pub struct Proposal {
    pub category_account_id: Option<Uuid>,
    pub payee_id: Option<Uuid>,
    pub contact_id: Option<Uuid>,
    #[serde(deserialize_with = "null_default")]
    pub tags: Vec<String>,
    pub description: Option<String>,
    pub source: String,
    pub rule_id: Option<Uuid>,
    pub rule_name: Option<String>,
}

pub fn propose(rules: &RuleSet, history: &HashMap<String, Uuid>, row: &StatementRow, merchant_key: &str) -> Proposal {
    let from_history = history.get(merchant_key).copied();
    match rules.find(row) {
        Some(r) => Proposal {
            category_account_id: r.actions.category_account_id.or(from_history),
            payee_id: r.actions.payee_id,
            contact_id: r.actions.contact_id,
            tags: r.actions.tags.clone(),
            description: r.actions.description.clone().filter(|d| !d.trim().is_empty()),
            source: "rule".into(),
            rule_id: Some(r.id),
            rule_name: Some(r.name.clone()),
        },
        None => match from_history {
            Some(cat) => Proposal { category_account_id: Some(cat), source: "history".into(), ..Default::default() },
            None => Proposal { source: "none".into(), ..Default::default() },
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(priority: i32, name: &str, conditions: Conditions, cat: u128) -> Rule {
        Rule {
            id: Uuid::from_u128(priority as u128),
            name: name.into(),
            priority,
            active: true,
            conditions,
            actions: Actions { category_account_id: Some(Uuid::from_u128(cat)), ..Default::default() },
        }
    }

    fn row(desc: &str, amount: i64) -> StatementRow<'_> {
        StatementRow { account_id: Uuid::nil(), description: desc, amount_minor: amount }
    }

    #[test]
    fn contains_all_any_regex_direction_amount() {
        let set = RuleSet::new(vec![
            rule(10, "conad", Conditions { contains: vec!["CONAD".into()], ..Default::default() }, 100),
            rule(20, "salary", Conditions { contains_any: vec!["stipendio".into(), "salary".into()], direction: Some("in".into()), ..Default::default() }, 200),
            rule(30, "big pos", Conditions { regex: Some(r"pos\s+\w+".into()), amount_min_minor: Some(10_000), direction: Some("out".into()), ..Default::default() }, 300),
        ]);
        assert_eq!(set.find(&row("Pagamento POS Conad Supermercato", -3876)).unwrap().name, "conad");
        assert_eq!(set.find(&row("STIPENDIO GENNAIO", 150000)).unwrap().name, "salary");
        assert!(set.find(&row("Stipendio rimborsato", -100)).is_none()); // direction mismatch
        assert!(set.find(&row("POS Mediaworld", -5_000)).is_none()); // under the minimum
        assert_eq!(set.find(&row("POS Mediaworld", -20_000)).unwrap().name, "big pos");
    }

    #[test]
    fn lowest_priority_number_wins_and_inactive_rules_are_ignored() {
        let mut off = rule(1, "off", Conditions { contains: vec!["bar".into()], ..Default::default() }, 1);
        off.active = false;
        let set = RuleSet::new(vec![
            rule(50, "second", Conditions { contains: vec!["bar".into()], ..Default::default() }, 2),
            rule(40, "first", Conditions { contains: vec!["bar".into()], ..Default::default() }, 3),
            off,
        ]);
        assert_eq!(set.len(), 2);
        assert_eq!(set.find(&row("BAR ROMA", -100)).unwrap().name, "first");
    }

    #[test]
    fn account_scope() {
        let acc = Uuid::from_u128(7);
        let set = RuleSet::new(vec![rule(1, "card only", Conditions { account_id: Some(acc), contains: vec!["x".into()], ..Default::default() }, 1)]);
        assert!(set.find(&row("x", -1)).is_none());
        assert!(set.find(&StatementRow { account_id: acc, description: "x", amount_minor: -1 }).is_some());
    }

    #[test]
    fn validation() {
        assert!(Conditions::default().validate().is_err());
        assert!(Conditions { regex: Some("(".into()), ..Default::default() }.validate().is_err());
        assert!(Conditions { contains: vec!["a".into()], direction: Some("sideways".into()), ..Default::default() }.validate().is_err());
        assert!(Conditions { contains: vec!["a".into()], ..Default::default() }.validate().is_ok());
    }

    #[test]
    fn history_fills_in_when_no_rule_matches() {
        let set = RuleSet::new(vec![]);
        let mut history = HashMap::new();
        history.insert("PULCINELLA".to_string(), Uuid::from_u128(9));
        let p = propose(&set, &history, &row("PULCINELLA 12", -100), "PULCINELLA");
        assert_eq!((p.source.as_str(), p.category_account_id), ("history", Some(Uuid::from_u128(9))));
        let p = propose(&set, &history, &row("UNKNOWN", -100), "UNKNOWN");
        assert_eq!((p.source.as_str(), p.category_account_id), ("none", None));
    }
}
