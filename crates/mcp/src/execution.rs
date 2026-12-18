//! Project Plan wire types. Actor, transport and project identity come from the host.
use super::{schemars, Deserialize, Serialize};

// Keep nested operations closed, preserve explicit empty arrays, and omit absent
// fields. In particular a missing Work field must never clear a legacy value.
macro_rules! record {
    ($name:ident { $($req:ident : $ty:ty,)* } $($opt:ident : $optional:ty),* $(,)?) => {
        #[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        #[schemars(inline)]
        pub(super) struct $name {
            $($req: $ty,)*
            $(#[serde(skip_serializing_if="Option::is_none")]
              $opt: Option<$optional>,)*
        }
    };
}

macro_rules! choices {
    ($name:ident { $($val:ident),* }) => {
        #[allow(non_camel_case_types)]
        #[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
        #[schemars(inline)]
        enum $name { $($val),* }
    };
}

choices!(View {
    summary,
    scope,
    plan,
    work,
    gaps,
    criterion
});
choices!(Mode { peek, take, resume });
choices!(Disposition {
    Included,
    Deferred,
    Excluded,
    Unresolved
});
choices!(Verification { Increment, Target });
choices!(EvidenceKind {
    test,
    manual,
    artifact
});
choices!(Finding {
    Pass,
    Fail,
    Inconclusive
});
choices!(ResultKind {
    checkpoint,
    Completed,
    Partial,
    Blocked,
    Failed,
    Interrupted,
    verification,
    reconciliation
});

record!(Filters {} outcome_id:String, increment_id:String, status:String, query:String);
record!(Status {} view:View, ids:Vec<String>, filters:Filters, cursor:String,
    known_revision:String, budget_bytes:u32);
record!(Next {mode:Mode,} project_ref:String, work_id:String, claim_id:String,
    request_id:String, known_packet_revision:String, budget_bytes:u32);

record!(Candidate {
    id: String,
    identity: String,
    reference: String,
});
record!(Blocker {
    cause: String,
    resume_when: String,
});
record!(Evidence {
    id:String, criterion_id:String, criterion_revision:String, result:Finding,
    evidence_kind:EvidenceKind, observation:String, reference:String,
} scope:String, impact_generation:String, after_change:bool, candidate_id:String, subject:String,
    resolves:Vec<String>, carry_from:String);

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(untagged, deny_unknown_fields, rename_all_fields = "camelCase")]
#[schemars(inline)]
enum Subject {
    Work { work_id: String },
    Criterion { criterion_id: String },
}

record!(WorkResult {
    project_ref:String, request_id:String, subject:Subject, result_kind:ResultKind, summary:String,
} expected_work_revision:String, work_basis_revision:String, dependency_basis:String,
    claim_id:String, next_action:String, blocker:Blocker, evidence:Vec<Evidence>,
    affected_criteria:Vec<String>, candidate:Candidate, references:Vec<String>,
    result_basis:String, output_basis:String, strategy:String, release_assignment:bool,
    follow_up_suggestions:Vec<String>, budget_bytes:u32);

choices!(PlanAction {
    createPlan,
    updatePlan,
    adoptScope
});
choices!(WorkAction {
    createWork,
    attachWork,
    patchWork,
    detachWork
});
choices!(OutcomeAction { putOutcome });
choices!(CriterionAction { putCriterion });
choices!(IncrementAction { putIncrement });
choices!(DependencyAction { putDependency });
choices!(CandidateAction { setCandidate });
choices!(RevisionAction {
    retireOutcome,
    retireCriterion,
    retireIncrement,
    removeDependency,
    invalidateCriterion,
    setBlock,
    resolveBlock,
    recoverClaim
});

record!(Plan {op:PlanAction,} id:String, revision:String, product_goal:String,
    target_description:String, constraints:String, reason:String);
record!(Work {op:WorkAction, id:String,} revision:String, link_revision:String, title:String,
    objective:String, owner:String, area:String, priority:String, status:String, next_action:String,
    links:String, increment_id:String, criterion_ids:Vec<String>, outcome_ids:Vec<String>,
    work_acceptance:String, order:u32, refs:Vec<String>, reason:String);
record!(Outcome {op:OutcomeAction, id:String,} title:String, disposition:Disposition,
    revision:String, order:u32, priority:String, intent:String, refs:Vec<String>, reason:String);
record!(Criterion {op:CriterionAction, id:String,} outcome_id:String, scope:String, statement:String,
    verification_basis:Verification, evidence_kind:EvidenceKind, revision:String, refs:Vec<String>, reason:String);
record!(Increment {op:IncrementAction, id:String,} title:String, usable_outcome:String,
    revision:String, order:u32, refs:Vec<String>, reason:String);
record!(Dependency {op:DependencyAction, id:String,} predecessor_work_id:String,
    successor_work_id:String, rationale:String, revision:String);
record!(SetCandidate {op:CandidateAction, candidate:Candidate,} reason:String);
record!(Revise {op:RevisionAction, id:String,} revision:String, reason:String, claim_id:String, link_revision:String, resume_when:String, owner:String, scope:String, reference:String);

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(untagged)]
#[schemars(inline)]
enum Operation {
    Plan(Plan),
    Outcome(Outcome),
    Criterion(Criterion),
    Increment(Increment),
    Work(Work),
    Dependency(Dependency),
    Candidate(SetCandidate),
    Revision(Revise),
}

record!(Update {project_ref:String, request_id:String, operations:Vec<Operation>,}
    expected_scope_revision:String, budget_bytes:u32);

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{from_value, json, to_value};

    #[test]
    fn sparse_edits_preserve_absences_and_reject_extra_fields() {
        let mut input = json!({
            "projectRef":"ref", "requestId":"req",
            "operations":[{"op":"patchWork","id":"w","revision":"3",
                "linkRevision":"1","criterionIds":[]}]
        });
        let edit = from_value::<Update>(input.clone()).unwrap();
        assert_eq!(to_value(edit).unwrap(), input);
        input["operations"][0]["role"] = json!("direction");
        assert!(from_value::<Update>(input).is_err());
        assert!(from_value::<Next>(json!({"mode":"take","_access":{}})).is_err());
        assert!(from_value::<Subject>(json!({"workId":"w","criterionId":"c"})).is_err());
    }
}
