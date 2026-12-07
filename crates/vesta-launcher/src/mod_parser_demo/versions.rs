//! DEMO (VES-242): best-effort version range checks for dependency warnings. Fabric/Quilt
//! ranges (`>=1.2 <2`, `~1.2`, `^1.2`, `1.20.x`, `*`, `a || b`) and Maven ranges (`[1,2)`,
//! `[1.0,]`, `1.0`). Returns None when the range or version can't be understood, so callers
//! never warn on a guess.

use std::cmp::Ordering;

/// Numeric-first comparison: `1.20.1` < `1.20.10`; `-beta` style suffixes sort before release.
pub fn compare(a: &str, b: &str) -> Ordering {
    let split = |v: &str| -> (Vec<u64>, String) {
        let v = v.trim().trim_start_matches(['v', 'V']);
        let (core, pre) = match v.find(['-', '+']) {
            // A bare trailing `-` (`>=1.9.3-`) means "lowest pre-release": "0" sorts first.
            Some(at) if v.as_bytes()[at] == b'-' => (&v[..at], v[at + 1..].split('+').next().filter(|p| !p.is_empty()).unwrap_or("0").to_string()),
            Some(at) => (&v[..at], String::new()),
            None => (v, String::new()),
        };
        (core.split('.').map(|p| p.chars().take_while(char::is_ascii_digit).collect::<String>().parse().unwrap_or(0)).collect(), pre)
    };
    let (a, ap) = split(a);
    let (b, bp) = split(b);
    for i in 0..a.len().max(b.len()) {
        match a.get(i).unwrap_or(&0).cmp(b.get(i).unwrap_or(&0)) {
            Ordering::Equal => {}
            other => return other,
        }
    }
    match (ap.is_empty(), bp.is_empty()) {
        (true, true) => Ordering::Equal,
        (true, false) => Ordering::Greater,
        (false, true) => Ordering::Less,
        _ => compare_pre(&ap, &bp),
    }
}

/// SemVer pre-release order (Fabric uses it for `1.20-2.16.37` style versions): dot-separated
/// identifiers, numeric ones compared as numbers and before alphanumeric ones.
fn compare_pre(a: &str, b: &str) -> Ordering {
    let (mut x, mut y) = (a.split('.'), b.split('.'));
    loop {
        match (x.next(), y.next()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(p), Some(q)) => {
                let order = match (p.parse::<u64>(), q.parse::<u64>()) {
                    (Ok(m), Ok(n)) => m.cmp(&n),
                    (Ok(_), Err(_)) => Ordering::Less,
                    (Err(_), Ok(_)) => Ordering::Greater,
                    _ => p.cmp(q),
                };
                if order != Ordering::Equal {
                    return order;
                }
            }
        }
    }
}

fn parsable(v: &str) -> bool {
    v.trim().trim_start_matches(['v', 'V']).chars().next().is_some_and(|c| c.is_ascii_digit())
}

pub fn satisfies(version: &str, range: &str) -> Option<bool> {
    let range = range.trim();
    if range.is_empty() || range == "*" {
        return Some(true);
    }
    if !parsable(version) {
        return None;
    }
    if range.starts_with('[') || range.starts_with('(') {
        return maven(version, range);
    }
    let mut any_known = false;
    for alt in range.split("||") {
        let mut all = Some(true);
        for term in alt.split_whitespace() {
            all = match (all, fabric_term(version, term)) {
                (Some(true), r) => r,
                (other, _) => other,
            };
        }
        match all {
            Some(true) => return Some(true),
            Some(false) => any_known = true,
            None => {}
        }
    }
    any_known.then_some(false)
}

fn fabric_term(version: &str, term: &str) -> Option<bool> {
    let ops = [">=", "<=", ">", "<", "=", "~", "^"];
    let (op, v) = ops.iter().find_map(|op| term.strip_prefix(op).map(|rest| (*op, rest))).unwrap_or(("", term));
    if v == "*" || v.is_empty() {
        return Some(true);
    }
    if !parsable(v) {
        return None;
    }
    let wildcard = v.split('.').any(|p| p == "x" || p == "X" || p == "*");
    let base = v.split('.').take_while(|p| !matches!(*p, "x" | "X" | "*")).collect::<Vec<_>>().join(".");
    let c = compare(version, &base);
    // Prefix checks (~, ^, 1.20.x) look at the release part only: `~1.20-alpha.23` is 1.20.*.
    let base = base.split(['-', '+']).next().unwrap_or(&base).to_string();
    let prefix = |n: usize| {
        let want: Vec<&str> = base.split('.').take(n).collect();
        let have: Vec<&str> = version.split(['.', '-', '+']).take(n).collect();
        want.iter().zip(&have).all(|(w, h)| compare(w, h) == Ordering::Equal)
    };
    Some(match op {
        ">=" => c != Ordering::Less,
        "<=" => c != Ordering::Greater,
        ">" => c == Ordering::Greater,
        "<" => c == Ordering::Less,
        "~" => c != Ordering::Less && prefix(2.min(base.split('.').count())),
        "^" => c != Ordering::Less && prefix(1),
        _ if wildcard => prefix(base.split('.').count()),
        _ => c == Ordering::Equal,
    })
}

fn maven(version: &str, range: &str) -> Option<bool> {
    // Several ranges can be joined with commas between brackets: "[1,2),[3,4)".
    let mut sets = Vec::new();
    let mut depth = 0;
    let mut start = 0;
    for (i, c) in range.char_indices() {
        match c {
            '[' | '(' => {
                if depth == 0 { start = i; }
                depth += 1;
            }
            ']' | ')' => {
                depth -= 1;
                if depth == 0 { sets.push(&range[start..=i]); }
            }
            _ => {}
        }
    }
    if sets.is_empty() {
        return None;
    }
    Some(sets.iter().any(|set| {
        let inner = &set[1..set.len() - 1];
        let (lo_inc, hi_inc) = (set.starts_with('['), set.ends_with(']'));
        match inner.split_once(',') {
            None => compare(version, inner) == Ordering::Equal,
            Some((lo, hi)) => {
                let (lo, hi) = (lo.trim(), hi.trim());
                let lo_ok = lo.is_empty() || match compare(version, lo) { Ordering::Greater => true, Ordering::Equal => lo_inc, Ordering::Less => false };
                let hi_ok = hi.is_empty() || match compare(version, hi) { Ordering::Less => true, Ordering::Equal => hi_inc, Ordering::Greater => false };
                lo_ok && hi_ok
            }
        }
    }))
}

#[cfg(test)]
mod tests {
    use super::satisfies;

    /// Repros from a 381-mod Fabric 1.20.1 pack: labels/suppsquared (moonlight 1.20-2.16.37),
    /// sophisticatedbackpacks (sophisticatedcore 1.20.1-1.2.7.15.166) and Mo-Glass were reported
    /// as unmet or wrong-version because pre-release parts were compared as plain strings.
    #[test]
    fn fabric_prerelease_ranges() {
        assert_eq!(satisfies("1.20-2.16.37", ">=1.20-2.5.0"), Some(true));
        assert_eq!(satisfies("1.20.1-1.2.7.15.166", ">=1.20.1-1.2.7.7 <1.20.4"), Some(true));
        assert_eq!(satisfies("1.20.1", "~1.20-alpha.23.17.a"), Some(true));
        assert_eq!(satisfies("1.20.1-1.4.3", "<1.20.1-2.0.0"), Some(true));
        assert_eq!(satisfies("1.21.1", "~1.20-alpha.23.17.a"), Some(false));
        // SimpleCopperPipes wants frozenlib `>=1.9.3-`; 1.9.3-mc1.20.1 was reported as unmet.
        assert_eq!(satisfies("1.9.3-mc1.20.1", ">=1.9.3-"), Some(true));
        assert_eq!(satisfies("1.9.2", ">=1.9.3-"), Some(false));
    }
}
