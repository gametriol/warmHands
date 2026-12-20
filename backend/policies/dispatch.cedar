// WarmHands Dispatch Governance Policies (AWS Cedar)
// Evaluated in-process via @cedar-policy/cedar-wasm before every DynamoDB mutation.

// Rule 1: Verified volunteers and coordinators may claim bundles within carry capacity.
@id("permit-verified-volunteer-claim")
permit(
  principal is WarmHands::Actor,
  action == WarmHands::Action::"claim",
  resource is WarmHands::Bundle
)
when {
  principal.verified == true &&
  (principal.role == "Volunteer" || principal.role == "Coordinator") &&
  resource.quantity <= principal.maxCarryCapacity
};

// Rule 1b: Explicit forbid diagnostic when a verified actor exceeds carry limit.
@id("forbid-over-capacity-claim")
forbid(
  principal is WarmHands::Actor,
  action == WarmHands::Action::"claim",
  resource is WarmHands::Bundle
)
when {
  principal.verified == true &&
  resource.quantity > principal.maxCarryCapacity
};

// Rule 2: Cold-Wave Priority Override — while any active shelter is in CRITICAL COLD-WAVE
// (tempC <= 7), non-critical shelters (> 7C) cannot claim CRITICAL thermal bundles.
@id("forbid-cold-wave-noncritical-claim")
forbid(
  principal is WarmHands::Actor,
  action == WarmHands::Action::"claim",
  resource is WarmHands::Bundle
)
when {
  principal.verified == true &&
  context.anyCriticalColdWave == true &&
  resource.priorityTier == "CRITICAL" &&
  context has targetShelter &&
  context.targetShelter.tempC > 7
};

// Rule 3a: Verified volunteers and coordinators can mark claimed bundles delivered.
@id("permit-verified-deliver")
permit(
  principal is WarmHands::Actor,
  action == WarmHands::Action::"deliver",
  resource is WarmHands::Bundle
)
when {
  principal.verified == true &&
  (principal.role == "Volunteer" || principal.role == "Coordinator")
};

// Rule 3b: Only verified Coordinators may update shelter needs or invoke emergency overrides.
@id("permit-coordinator-governance")
permit(
  principal is WarmHands::Actor,
  action in [
    WarmHands::Action::"updateShelterNeed",
    WarmHands::Action::"emergencyOverride"
  ],
  resource
)
when {
  principal.verified == true &&
  principal.role == "Coordinator"
};

// Rule 3c: Explicit forbid when non-Coordinator verified actors attempt governance mutations.
@id("forbid-non-coordinator-governance")
forbid(
  principal is WarmHands::Actor,
  action in [
    WarmHands::Action::"updateShelterNeed",
    WarmHands::Action::"emergencyOverride"
  ],
  resource
)
when {
  principal.verified == true
}
unless {
  principal.role == "Coordinator"
};

// Rule 4: Unverified actors are explicitly denied all mutating actions.
@id("forbid-unverified-mutations")
forbid(
  principal is WarmHands::Actor,
  action in [
    WarmHands::Action::"claim",
    WarmHands::Action::"deliver",
    WarmHands::Action::"updateShelterNeed",
    WarmHands::Action::"emergencyOverride"
  ],
  resource
)
unless {
  principal.verified == true
};
