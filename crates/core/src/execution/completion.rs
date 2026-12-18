//! Recorded working observations guide selection. Delivery coverage belongs
//! to an immutable candidate, even if work continues on another checkout.
use super::*;

fn fields(input: &Value, allowed: &[&str]) -> Result<()> {
    for k in input.as_object().context("Expected an object")?.keys() {
        ensure!(allowed.contains(&k.as_str()), "Unknown field {k}");
    }
    Ok(())
}

pub(super) fn impact(s: &mut State, id: &str) -> Result<()> {
    let c = s.criteria.get_mut(id).context("Unknown criterion")?;
    let n = field(c, "impactGeneration", 20, true)?.parse::<u64>()?;
    c["impactGeneration"] = json!(n
        .checked_add(1)
        .context("Impact generation exhausted")?
        .to_string());
    Ok(())
}

// Accept a commit/digest, explicit release version or numbered artifact.
// The reference may be a path. Identity alone must distinguish the build.
fn immutable(identity: &str) -> bool {
    use std::sync::OnceLock;
    static PATTERN: OnceLock<regex::Regex> = OnceLock::new();
    let pattern = PATTERN.get_or_init(|| {
        regex::Regex::new(concat!(
            r"(?i)^(?:",
            r"[0-9a-f]{7,64}(?:[ +@:_#-]+[\w.+#:-]+)?",
            r"|sha256:[0-9a-f]{64}",
            r"|v?[0-9]+(?:\.[0-9]+){1,3}(?:[-+][\w.-]+)?",
            r"|(?:commit|build|release|artifact|version|candidate|sha)[ :=_#-]+[\w.+-]*[0-9][\w.+-]*",
            r")$"
        )).expect("candidate pattern")
    });
    pattern.is_match(identity) || Uuid::parse_str(identity).is_ok()
}

pub(super) fn candidate(s: &mut State, input: &Value, actor: &str, now: &str) -> Result<()> {
    fields(input, &["id", "identity", "reference"])?;
    let id = crate::id(input, "id")?;
    let identity = field(input, "identity", 256, true)?;
    let reference = field(input, "reference", 1024, true)?;
    if let Some(old) = s.candidates.get(id) {
        ensure!(
            old["identity"] == identity && old["reference"] == reference,
            "Candidate identity and reference are immutable"
        );
    } else {
        ensure!(
            immutable(identity),
            "Use an immutable candidate identity such as a commit SHA, v1.2.0 or build-123"
        );
        ensure!(
            !s.candidates.values().any(|v| v["identity"] == identity),
            "Select the existing candidate ID for this identity"
        );
        s.candidates.insert(
            id.into(),
            json!({"id":id,"identity":identity,"reference":reference,
            "createdAt":now,"author":actor}),
        );
    }
    s.plan["candidateId"] = json!(id);
    Ok(())
}

pub(super) fn evidence(
    s: &mut State,
    input: &Value,
    actor: &str,
    now: &str,
    after: bool,
    stale: bool,
) -> Result<()> {
    fields(
        input,
        &[
            "id",
            "criterionId",
            "criterionRevision",
            "impactGeneration",
            "afterChange",
            "candidateId",
            "subject",
            "result",
            "evidenceKind",
            "observation",
            "reference",
            "resolves",
            "carryFrom",
            "scope",
        ],
    )?;
    let id = crate::id(input, "id")?;
    ensure!(!s.evidence.contains_key(id), "Evidence ID already recorded");
    let cid = crate::id(input, "criterionId")?;
    let c = s.criteria.get(cid).context("Unknown criterion")?;
    let revision = field(input, "criterionRevision", 80, true)?;
    let result = field(input, "result", 20, true)?;
    ensure!(
        matches!(result, "Pass" | "Fail" | "Inconclusive"),
        "Invalid evidence result"
    );
    let kind = field(input, "evidenceKind", 20, true)?;
    ensure!(
        matches!(kind, "test" | "manual" | "artifact"),
        "Invalid evidence kind"
    );
    ensure!(
        c["revision"] != revision || c["evidenceKind"] == kind,
        "Evidence kind differs from criterion"
    );
    ensure!(text(&c["scope"])==text(&input["scope"]),"Evidence must match the exact criterion scope");
    field(input, "observation", 2048, true)?;
    field(input, "reference", 1024, true)?;
    let mut e = input.clone();
    let candidate = !input["candidateId"].is_null();
    let changed = input["afterChange"] == true;
    ensure!(
        input["afterChange"].is_boolean() || input["afterChange"].is_null(),
        "afterChange must be a boolean"
    );
    ensure!(
        !changed || after && input["impactGeneration"].is_null(),
        "afterChange requires a contributing change and no explicit generation"
    );
    if candidate {
        let target = s
            .candidates
            .get(crate::id(input, "candidateId")?)
            .context("Unknown candidate")?;
        ensure!(
            input["subject"].is_null() || input["subject"] == target["identity"],
            "Candidate subject mismatch"
        );
        e["subject"] = target["identity"].clone();
    } else {
        field(input, "subject", 512, true)?;
    }
    if changed || candidate && input["impactGeneration"].is_null() {
        e["impactGeneration"] = c["impactGeneration"].clone();
    } else {
        field(input, "impactGeneration", 80, true)?;
    }
    // Never let a stale execution receipt become current by coincidence.
    if stale
        || c["revision"] != revision
        || (!candidate && c["impactGeneration"] != e["impactGeneration"])
    {
        e["stale"] = json!(true);
    }
    if !input["resolves"].is_null() {
        let ids = input["resolves"]
            .as_array()
            .context("Expected failure IDs")?;
        ensure!(
            ids.len() <= 32 && (ids.is_empty() || result == "Pass"),
            "Only a Pass may resolve up to 32 failures"
        );
        for rid in ids {
            let failure = s
                .evidence
                .get(rid.as_str().context("Invalid failure ID")?)
                .context("Unknown failure")?;
            ensure!(
                failure["criterionId"] == cid
                    && failure["criterionRevision"] == revision
                    && failure["result"] == "Fail",
                "Resolve a failure for the same criterion revision"
            );
        }
    }
    if !input["carryFrom"].is_null() {
        let src = s
            .evidence
            .get(crate::id(input, "carryFrom")?)
            .context("Unknown source evidence")?;
        ensure!(
            candidate
                && c["verificationBasis"] == "Increment"
                && result == "Pass"
                && input["resolves"].as_array().is_none_or(Vec::is_empty),
            "Only Increment Pass may be carried forward. Recheck failures directly"
        );
        ensure!(
            src["criterionId"] == cid
                && src["criterionRevision"] == revision
                && src["result"] == "Pass"
                && src["candidateId"].is_null()
                && src["stale"] != true
                && src["impactGeneration"] == c["impactGeneration"]
                && e["impactGeneration"] == c["impactGeneration"],
            "Carry an applicable working Pass from this criterion"
        );
        let (working, _) = readings(
            c,
            s.evidence.values().filter(|x| x["criterionId"] == cid),
            &Value::Null,
        );
        ensure!(
            working.state() == "Pass",
            "Resolve working failures before carrying evidence"
        );
    }
    e["observedAt"] = json!(now);
    e["reporter"] = json!(actor);
    e["provenance"] = json!("reported");
    s.evidence.insert(id.to_owned(), e);
    Ok(())
}

#[derive(Default)]
struct Observations<'a> {
    pass: Option<&'a str>,
    fails: Vec<&'a str>,
    resolved: HashSet<&'a str>,
    inconclusive: bool,
    available: bool,
}

impl<'a> Observations<'a> {
    fn record(&mut self, e: &'a Value) {
        let Some(id) = e["id"].as_str() else { return };
        match e["result"].as_str() {
            Some("Pass") => {
                self.pass = Some(self.pass.map_or(id, |p| p.min(id)));
                self.resolved.extend(list(&e["resolves"]));
            }
            Some("Fail") => self.fails.push(id),
            _ => self.inconclusive = true,
        }
    }

    fn failure(&self) -> Option<&'a str> {
        self.fails
            .iter()
            .copied()
            .filter(|id| !self.resolved.contains(id))
            .min()
    }

    fn state(&self) -> &'static str {
        match (self.pass.is_some(), self.failure().is_some()) {
            (true, true) => "Conflict",
            (false, true) => "Fail",
            (true, false) => "Pass",
            _ if self.inconclusive => "Inconclusive",
            _ => "Unknown",
        }
    }
}

fn readings<'a>(
    c: &Value,
    rows: impl Iterator<Item = &'a Value>,
    candidate: &Value,
) -> (Observations<'a>, Observations<'a>) {
    let mut working = Observations::default();
    let mut delivery = Observations::default();
    // Keep an explicit carry attached to the original generation. A later
    // checkout change must neither erase it nor revive a disputed source.
    let mut carry = Vec::new();
    let mut past: HashMap<&str, Observations> = HashMap::new();
    for e in rows {
        if e["criterionRevision"] != c["revision"] {
            continue;
        }
        if e["result"] == "Pass" {
            working.available = true
        }
        if e["stale"] == true {
            continue;
        }
        if e["candidateId"].is_null() {
            if e["impactGeneration"] == c["impactGeneration"] {
                working.record(e)
            } else {
                past.entry(text(&e["impactGeneration"]))
                    .or_default()
                    .record(e);
            }
        } else if &e["candidateId"] == candidate {
            if !e["carryFrom"].is_null() {
                carry.push(e);
            } else {
                delivery.record(e)
            }
        }
    }
    for e in carry {
        let basis = if e["impactGeneration"] == c["impactGeneration"] {
            Some(&working)
        } else {
            past.get(text(&e["impactGeneration"]))
        };
        if basis.is_some_and(|b| b.state() == "Pass") {
            delivery.record(e)
        }
    }
    (working, delivery)
}

pub(super) fn evaluate(s: &State) -> HashMap<String, Value> {
    let mut groups: HashMap<&str, Vec<&Value>> = HashMap::new();
    for e in s.evidence.values() {
        if let Some(cid) = e["criterionId"].as_str() {
            groups.entry(cid).or_default().push(e);
        }
    }
    let candidate = &s.plan["candidateId"];
    let mut status = HashMap::with_capacity(s.criteria.len());
    for (id, c) in &s.criteria {
        let rows = groups.remove(id.as_str()).unwrap_or_default();
        let (w, d) = readings(c, rows.into_iter(), candidate);
        let work = w.state();
        let target = d.state();
        let (action, reason) = if target == "Pass" {
            ("complete", "Covered on selected candidate")
        } else if target == "Fail" || target == "Conflict" {
            if work == "Pass"
                && d.fails
                    .iter()
                    .all(|id| d.resolved.contains(id) || w.resolved.contains(id))
            {
                (
                    "create_candidate",
                    "Working fix verified. Select a corrected candidate",
                )
            } else if target == "Conflict" {
                ("verify", "Reconcile the candidate failure")
            } else {
                ("repair", "Candidate failed")
            }
        } else if work == "Fail" {
            ("repair", "Working verification failed")
        } else if work == "Conflict" {
            ("verify", "Reconcile conflicting working evidence")
        } else if work == "Pass" && candidate.is_null() {
            ("create_candidate", "Select a delivery candidate")
        } else if work == "Pass" || w.available || w.inconclusive || d.inconclusive {
            ("verify", "Check applicable evidence for this criterion")
        } else {
            ("unknown", "No current observation of implementation")
        };
        let mut v = json!({"action":action,"reason":reason,"covered":target=="Pass","implementation":work,"coverage":target});
        if let Some(pass) = w.pass {
            v["passId"] = json!(pass)
        }
        if let Some(pass) = d.pass {
            v["coverageId"] = json!(pass)
        }
        if let Some(fail) = d.failure().or_else(|| w.failure()) {
            v["failureId"] = json!(fail);
        }
        status.insert(id.clone(), v);
    }
    status
}

#[cfg(test)]
mod tests {
    use super::*;
    const CID: &str = "09c3c6b7-41e1-4dad-8d15-ca76255cf42e";

    fn plan(basis: &str) -> State {
        let mut s = State::default();
        s.plan = json!({});
        s.criteria.insert(CID.into(),json!({"id":CID,"verificationBasis":basis,"evidenceKind":"test","revision":"1","impactGeneration":"1"}));
        s
    }
    fn select(s: &mut State, identity: &str) -> Result<String> {
        let id = Uuid::new_v4().to_string();
        candidate(
            s,
            &json!({"id":id,"identity":identity,"reference":"artifacts/app.exe"}),
            "director",
            "today",
        )?;
        Ok(id)
    }
    fn observation(result: &str) -> Value {
        json!({"id":Uuid::new_v4().to_string(),"criterionId":CID,"criterionRevision":"1","evidenceKind":"test","result":result,
          "observation":"Restored the original note after restarting","reference":"test notes::restart"})
    }
    fn on_candidate(id: &str, result: &str) -> Value {
        let mut row = observation(result);
        row["candidateId"] = json!(id);
        row
    }
    fn working(generation: &str, result: &str) -> Value {
        let mut row = observation(result);
        row["subject"] = json!("working copy revision 5");
        row["impactGeneration"] = json!(generation);
        row
    }
    fn report(s: &mut State, row: &Value) -> Result<()> {
        evidence(s, row, "tester", "today", false, false)
    }
    fn state(s: &State) -> Value {
        evaluate(s).remove(CID).unwrap()
    }

    #[test]
    fn report_after_change_and_do_not_promote_a_late_pass() -> Result<()> {
        let mut s = plan("Increment");
        assert_eq!(state(&s)["action"], "unknown");
        impact(&mut s, CID)?;
        let mut pass = working("1", "Pass");
        assert!(report(&mut s, &pass).is_ok());
        assert_eq!(state(&s)["implementation"], "Unknown");
        impact(&mut s, CID)?;
        pass = observation("Pass");
        pass["subject"] = json!("build-7");
        pass["afterChange"] = json!(true);
        assert!(report(&mut s, &pass).is_err());
        evidence(&mut s, &pass, "worker", "today", true, true)?;
        assert_eq!(state(&s)["implementation"], "Unknown");
        pass["id"] = json!(Uuid::new_v4().to_string());
        evidence(&mut s, &pass, "worker", "today", true, false)?;
        assert_eq!(state(&s)["action"], "create_candidate");
        let row = &s.evidence[pass["id"].as_str().unwrap()];
        assert_eq!(row["impactGeneration"], "3");
        assert_eq!(row["provenance"], "reported");
        assert_eq!(row["reporter"], "worker");
        Ok(())
    }

    #[test]
    fn carry_requires_current_increment_pass_and_never_waives_target() -> Result<()> {
        let mut s = plan("Increment");
        let first = select(&mut s, "v1.2.0")?;
        let source = working("1", "Pass");
        report(&mut s, &source)?;
        let mut carry = on_candidate(&first, "Pass");
        carry["carryFrom"] = source["id"].clone();
        carry["observation"] = json!("Storage component identical in release manifest");
        carry["reference"] = json!("manifest storage sha256");
        report(&mut s, &carry)?;
        assert_eq!(state(&s)["covered"], true);
        impact(&mut s, CID)?;
        assert_eq!(state(&s)["covered"], true);
        let second = select(&mut s, "build-17")?;
        assert_eq!(state(&s)["covered"], false);
        assert_eq!(state(&s)["action"], "verify");
        carry["candidateId"] = json!(second);
        carry["id"] = json!(Uuid::new_v4().to_string());
        assert!(report(&mut s, &carry).is_err());
        let mut target = plan("Target");
        let id = select(&mut target, "build-17")?;
        report(&mut target, &source)?;
        carry["candidateId"] = json!(id);
        assert!(report(&mut target, &carry).is_err());
        report(&mut target, &on_candidate(&id, "Pass"))?;
        assert_eq!(state(&target)["covered"], true);
        target.criteria.get_mut(CID).unwrap()["revision"] = json!("2");
        assert_eq!(state(&target)["covered"], false);
        Ok(())
    }

    #[test]
    fn failures_are_not_erased_by_late_pass_or_inconclusive_results() -> Result<()> {
        let mut s = plan("Target");
        let id = select(&mut s, "build-1")?;
        let fail = on_candidate(&id, "Fail");
        report(&mut s, &fail)?;
        report(&mut s, &on_candidate(&id, "Inconclusive"))?;
        assert_eq!(state(&s)["action"], "repair");
        impact(&mut s, CID)?;
        let mut fix = working("2", "Pass");
        fix["resolves"] = json!([fail["id"]]);
        report(&mut s, &fix)?;
        assert_eq!(state(&s)["action"], "create_candidate");
        assert_eq!(state(&s)["covered"], false);
        let next = select(&mut s, "build-2")?;
        assert_eq!(state(&s)["action"], "verify");
        report(&mut s, &on_candidate(&next, "Pass"))?;
        assert_eq!(state(&s)["covered"], true);
        let defect = on_candidate(&next, "Fail");
        report(&mut s, &defect)?;
        report(&mut s, &on_candidate(&next, "Pass"))?;
        assert_eq!(state(&s)["coverage"], "Conflict");
        assert_eq!(state(&s)["covered"], false);
        let mut checked = on_candidate(&next, "Pass");
        checked["resolves"] = json!([defect["id"]]);
        report(&mut s, &checked)?;
        assert_eq!(state(&s)["covered"], true);
        Ok(())
    }

    #[test]
    fn a_disputed_carry_is_not_revived_by_unrelated_changes() -> Result<()> {
        let mut s = plan("Increment");
        let id = select(&mut s, "build-12")?;
        let source = working("1", "Pass");
        report(&mut s, &source)?;
        let mut carry = on_candidate(&id, "Pass");
        carry["carryFrom"] = source["id"].clone();
        report(&mut s, &carry)?;
        assert_eq!(state(&s)["covered"], true);
        report(&mut s, &working("1", "Fail"))?;
        assert_eq!(state(&s)["covered"], false);
        carry["id"] = json!(Uuid::new_v4().to_string());
        assert!(report(&mut s, &carry).is_err());
        impact(&mut s, CID)?;
        report(&mut s, &working("2", "Pass"))?;
        assert_eq!(state(&s)["action"], "verify");
        assert_eq!(state(&s)["covered"], false);
        Ok(())
    }

    #[test]
    fn immutable_identity_and_evidence_validation() -> Result<()> {
        let mut s = plan("Target");
        for bad in ["latest", "main", "/tmp/app.exe", "refs/heads/feature123"] {
            assert!(select(&mut s, bad).is_err());
        }
        let id = select(&mut s, "7fe10ab")?;
        assert!(select(&mut s, "7fe10ab").is_err());
        assert!(candidate(
            &mut s,
            &json!({"id":id,"identity":"v1.2","reference":"artifact"}),
            "actor",
            "now"
        )
        .is_err());
        for key in [
            "criterionId",
            "criterionRevision",
            "observation",
            "reference",
            "result",
            "evidenceKind",
            "candidateId",
        ] {
            let mut proof = on_candidate(&id, "Pass");
            proof.as_object_mut().unwrap().remove(key);
            assert!(report(&mut s, &proof).is_err(), "{key}");
        }
        let mut spoof = on_candidate(&id, "Pass");
        spoof["provenance"] = json!("machine-checked");
        assert!(report(&mut s, &spoof).is_err());
        assert!(s.evidence.is_empty());
        Ok(())
    }
}
