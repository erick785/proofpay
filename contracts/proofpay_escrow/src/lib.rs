#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Bytes,
    BytesN, Env, String, Vec,
};

// Window & input safety bounds
pub const MIN_SUBMISSION_WINDOW_SECS: u64 = 30;
pub const MAX_SUBMISSION_WINDOW_SECS: u64 = 90 * 86_400; // 90 days
pub const MIN_REVIEW_WINDOW_SECS: u64 = 30;
pub const MAX_REVIEW_WINDOW_SECS: u64 = 30 * 86_400; // 30 days
pub const MIN_CHALLENGE_WINDOW_SECS: u64 = 15;
pub const MAX_CHALLENGE_WINDOW_SECS: u64 = 30 * 86_400; // 30 days
pub const MIN_DISPUTE_WINDOW_SECS: u64 = 30;
pub const MAX_DISPUTE_WINDOW_SECS: u64 = 30 * 86_400; // 30 days

pub const MAX_REPO_REF_LEN: u32 = 128;
pub const MAX_PR_REF_LEN: u32 = 256;
pub const MIN_COMMIT_SHA_LEN: u32 = 7;
pub const MAX_COMMIT_SHA_LEN: u32 = 64;
pub const MAX_REPORT_REF_LEN: u32 = 128;

const PASSKEY_CHALLENGE_V2_PREFIX: &[u8] = b"PROOFPAY:DISPUTE:V2:";
const BASE64URL_ALPHABET: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

// TTL thresholds & bump amounts (~31 days max entry TTL on Stellar Testnet)
const INSTANCE_LIFETIME_THRESHOLD: u32 = 120_000;
const INSTANCE_BUMP_AMOUNT: u32 = 535_000;
const PERSISTENT_LIFETIME_THRESHOLD: u32 = 120_000;
const PERSISTENT_BUMP_AMOUNT: u32 = 535_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum EscrowError {
    InvalidAmount = 1,
    InvalidChallengeWindow = 2,
    InvalidDeadline = 3,
    TokenNotAllowed = 4,
    BountyNotFound = 5,
    InvalidStateTransition = 6,
    InvalidScore = 7,
    ChallengeWindowNotElapsed = 8,
    ChallengeWindowExpired = 9,
    SubmissionDeadlinePassed = 10,
    SubmissionDeadlineNotReached = 11,
    ReviewDeadlinePassed = 12,
    ReviewDeadlineNotReached = 13,
    DisputeDeadlinePassed = 14,
    DisputeDeadlineNotReached = 15,
    PasskeyNotConfigured = 16,
    PasskeyUserPresenceMissing = 17,
    PasskeyChallengeMismatch = 18,
    PasskeyInvalidClientData = 19,
    ContributorMissing = 20,
    InvalidPasskeyFormat = 21,
    InputTooLong = 22,
    InvalidInput = 23,
    StaleVerdictRound = 24,
    CommitMismatch = 25,
    DuplicateSubmissionClaimed = 26,
    ArithmeticOverflow = 27,
    InvalidChallengeContext = 28,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum BountyStatus {
    Open = 0,
    Submitted = 1,
    VerifiedPassed = 2,
    VerifiedFailed = 3,
    Disputed = 4,
    Released = 5,
    Refunded = 6,
    Cancelled = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WebAuthnAssertion {
    pub authenticator_data: Bytes,
    pub client_data_json: Bytes,
    pub signature: BytesN<64>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowConfig {
    pub version: u32,
    pub admin: Address,
    pub verifier: Address,
    pub default_arbiter: Address,
    pub allowed_tokens: Vec<Address>,
    pub bounty_count: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Bounty {
    pub id: u64,
    pub maintainer: Address,
    pub contributor: Option<Address>,
    pub arbiter: Address,
    pub token_address: Address,
    pub amount: i128,
    pub repo_ref: String,
    pub criteria_hash: BytesN<32>,
    pub submission_deadline: u64,
    pub review_deadline: u64,
    pub challenge_window_secs: u64,
    pub challenge_deadline: u64,
    pub dispute_window_secs: u64,
    pub dispute_deadline: u64,
    pub status: BountyStatus,
    pub pr_ref: String,
    pub commit_sha: String,
    pub submission_count: u32,
    pub verdict_score: u32,
    pub report_sha256: Option<BytesN<32>>,
    pub report_ref: String,
    pub claimed_pr_key: Option<BytesN<32>>,
    pub claimed_commit_key: Option<BytesN<32>>,
    pub passkey_pubkey: Option<BytesN<65>>,
    pub passkey_nonce: u64,
    pub dispute_reason_hash: Option<BytesN<32>>,
    pub disputed_via_passkey: bool,
    pub resolution_hash: Option<BytesN<32>>,
    pub created_at: u64,
    pub verified_at: u64,
    pub settled_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    Verifier,
    DefaultArbiter,
    AllowedTokens,
    BountyCounter,
    Bounty(u64),
    DedupPr(BytesN<32>),
    DedupCommit(BytesN<32>),
}

// ---------------------------------------------------------------------------
// Structured On-Chain Events (indexed via Soroban RPC getEvents)
// ---------------------------------------------------------------------------

#[contractevent(sparse = false)]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountyCreated {
    #[topic]
    pub bounty_id: u64,
    pub maintainer: Address,
    pub arbiter: Address,
    pub token_address: Address,
    pub amount: i128,
    pub repo_ref: String,
    pub criteria_hash: BytesN<32>,
    pub submission_deadline: u64,
    pub review_deadline: u64,
    pub challenge_window_secs: u64,
    pub dispute_window_secs: u64,
    pub passkey_enabled: bool,
    pub timestamp: u64,
}

#[contractevent(sparse = false)]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PasskeyRotated {
    #[topic]
    pub bounty_id: u64,
    pub maintainer: Address,
    pub pubkey_hash: BytesN<32>,
    pub new_nonce: u64,
    pub timestamp: u64,
}

#[contractevent(sparse = false)]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WorkSubmitted {
    #[topic]
    pub bounty_id: u64,
    pub contributor: Address,
    pub pr_ref: String,
    pub commit_sha: String,
    pub submission_count: u32,
    pub timestamp: u64,
}

#[contractevent(sparse = false)]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VerdictRecorded {
    #[topic]
    pub bounty_id: u64,
    pub verifier: Address,
    pub submission_count: u32,
    pub commit_sha: String,
    pub passed: bool,
    pub score: u32,
    pub report_sha256: BytesN<32>,
    pub report_ref: String,
    pub challenge_deadline: u64,
    pub timestamp: u64,
}

#[contractevent(sparse = false)]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountyDisputed {
    #[topic]
    pub bounty_id: u64,
    pub maintainer: Address,
    pub reason_hash: BytesN<32>,
    pub via_passkey: bool,
    pub dispute_deadline: u64,
    pub timestamp: u64,
}

#[contractevent(sparse = false)]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DisputeResolved {
    #[topic]
    pub bounty_id: u64,
    pub arbiter: Address,
    pub release_to_contributor: bool,
    pub recipient: Address,
    pub amount: i128,
    pub resolution_hash: BytesN<32>,
    pub timestamp: u64,
}

#[contractevent(sparse = false)]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountyReleased {
    #[topic]
    pub bounty_id: u64,
    pub contributor: Address,
    pub token_address: Address,
    pub amount: i128,
    pub timestamp: u64,
}

#[contractevent(sparse = false)]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountyCancelled {
    #[topic]
    pub bounty_id: u64,
    pub maintainer: Address,
    pub token_address: Address,
    pub amount: i128,
    pub timestamp: u64,
}

#[contractevent(sparse = false)]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountyTimedOut {
    #[topic]
    pub bounty_id: u64,
    pub recipient: Address,
    pub token_address: Address,
    pub amount: i128,
    pub reason: String,
    pub timestamp: u64,
}

#[contract]
pub struct ProofPayEscrow;

impl ProofPayEscrow {
    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
    }

    fn bump_persistent(env: &Env, key: &DataKey) {
        if env.storage().persistent().has(key) {
            env.storage().persistent().extend_ttl(
                key,
                PERSISTENT_LIFETIME_THRESHOLD,
                PERSISTENT_BUMP_AMOUNT,
            );
        }
    }

    fn load_bounty(env: &Env, bounty_id: u64) -> Result<Bounty, EscrowError> {
        let key = DataKey::Bounty(bounty_id);
        let bounty: Bounty = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(EscrowError::BountyNotFound)?;
        Self::bump_persistent(env, &key);
        Ok(bounty)
    }

    fn save_bounty(env: &Env, bounty: &Bounty) {
        let key = DataKey::Bounty(bounty.id);
        env.storage().persistent().set(&key, bounty);
        Self::bump_persistent(env, &key);
    }

    fn is_token_allowed(env: &Env, token_address: &Address) -> bool {
        let allowed: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::AllowedTokens)
            .unwrap_or_else(|| Vec::new(env));
        for addr in allowed.iter() {
            if addr == *token_address {
                return true;
            }
        }
        false
    }

    fn release_dedup_claims(env: &Env, bounty: &mut Bounty) {
        if let Some(ref pr_key) = bounty.claimed_pr_key {
            env.storage()
                .persistent()
                .remove(&DataKey::DedupPr(pr_key.clone()));
        }
        if let Some(ref commit_key) = bounty.claimed_commit_key {
            env.storage()
                .persistent()
                .remove(&DataKey::DedupCommit(commit_key.clone()));
        }
        bounty.claimed_pr_key = None;
        bounty.claimed_commit_key = None;
    }

    fn retain_dedup_claims(env: &Env, bounty: &Bounty) {
        if let Some(ref pr_key) = bounty.claimed_pr_key {
            Self::bump_persistent(env, &DataKey::DedupPr(pr_key.clone()));
        }
        if let Some(ref commit_key) = bounty.claimed_commit_key {
            Self::bump_persistent(env, &DataKey::DedupCommit(commit_key.clone()));
        }
    }

    fn base64url_encode_32(input: &[u8; 32]) -> [u8; 43] {
        let mut out = [0u8; 43];
        let mut i = 0;
        while i < 10 {
            let b0 = input[3 * i];
            let b1 = input[3 * i + 1];
            let b2 = input[3 * i + 2];
            out[4 * i] = BASE64URL_ALPHABET[(b0 >> 2) as usize];
            out[4 * i + 1] = BASE64URL_ALPHABET[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize];
            out[4 * i + 2] = BASE64URL_ALPHABET[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize];
            out[4 * i + 3] = BASE64URL_ALPHABET[(b2 & 0x3f) as usize];
            i += 1;
        }
        let b0 = input[30];
        let b1 = input[31];
        out[40] = BASE64URL_ALPHABET[(b0 >> 2) as usize];
        out[41] = BASE64URL_ALPHABET[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize];
        out[42] = BASE64URL_ALPHABET[((b1 & 0x0f) << 2) as usize];
        out
    }

    fn count_needle_occurrences(haystack: &Bytes, needle: &[u8]) -> u32 {
        let h_len = haystack.len() as usize;
        let n_len = needle.len();
        if n_len == 0 || n_len > h_len {
            return 0;
        }
        let mut count = 0u32;
        let mut start = 0usize;
        while start + n_len <= h_len {
            let mut matched = true;
            let mut j = 0usize;
            while j < n_len {
                if haystack.get((start + j) as u32).unwrap_or(0) != needle[j] {
                    matched = false;
                    break;
                }
                j += 1;
            }
            if matched {
                count = count.saturating_add(1);
                start += n_len;
            } else {
                start += 1;
            }
        }
        count
    }

    /// Passkey Challenge v2: binds network_id, contract address, bounty_id, submission_count,
    /// passkey_nonce, report_sha256, challenge_deadline, and reason_hash.
    fn build_dispute_challenge_v2(
        env: &Env,
        bounty: &Bounty,
        reason_hash: &BytesN<32>,
    ) -> Result<BytesN<32>, EscrowError> {
        if bounty.status != BountyStatus::VerifiedPassed {
            return Err(EscrowError::InvalidChallengeContext);
        }
        let report_sha256 = bounty
            .report_sha256
            .as_ref()
            .ok_or(EscrowError::InvalidChallengeContext)?;

        let mut payload = Bytes::from_slice(env, PASSKEY_CHALLENGE_V2_PREFIX);
        payload.append(&Bytes::from_slice(env, &env.ledger().network_id().to_array()));
        payload.append(&Bytes::from_slice(env, b":"));

        let contract_str = env.current_contract_address().to_string();
        let mut strkey_buf = [0u8; 56];
        let str_len = contract_str.len() as usize;
        let copy_len = if str_len <= 56 { str_len } else { 56 };
        contract_str.copy_into_slice(&mut strkey_buf[..copy_len]);
        payload.append(&Bytes::from_slice(env, &strkey_buf[..copy_len]));
        payload.append(&Bytes::from_slice(env, b":"));

        payload.append(&Bytes::from_slice(env, &bounty.id.to_be_bytes()));
        payload.append(&Bytes::from_slice(env, &bounty.submission_count.to_be_bytes()));
        payload.append(&Bytes::from_slice(env, &bounty.passkey_nonce.to_be_bytes()));
        payload.append(&Bytes::from_slice(env, &report_sha256.to_array()));
        payload.append(&Bytes::from_slice(env, &bounty.challenge_deadline.to_be_bytes()));
        payload.append(&Bytes::from_slice(env, &reason_hash.to_array()));

        Ok(env.crypto().sha256(&payload).into())
    }

    fn verify_webauthn_secp256r1(
        env: &Env,
        passkey_pubkey: &BytesN<65>,
        expected_challenge: &BytesN<32>,
        assertion: &WebAuthnAssertion,
    ) -> Result<(), EscrowError> {
        // WebAuthn authenticatorData must be >= 37 bytes with UP (User Presence, bit 0) set at byte 32
        if assertion.authenticator_data.len() < 37 {
            return Err(EscrowError::PasskeyUserPresenceMissing);
        }
        let flags = assertion.authenticator_data.get(32).unwrap_or(0);
        if (flags & 0x01) == 0 {
            return Err(EscrowError::PasskeyUserPresenceMissing);
        }

        // Enforce WebAuthn assertion type and disallow duplicate/ambiguous challenge fields
        if assertion.client_data_json.len() < 32 || assertion.client_data_json.len() > 1024 {
            return Err(EscrowError::PasskeyInvalidClientData);
        }
        if Self::count_needle_occurrences(&assertion.client_data_json, b"\"type\":\"webauthn.get\"")
            != 1
        {
            return Err(EscrowError::PasskeyInvalidClientData);
        }
        if Self::count_needle_occurrences(&assertion.client_data_json, b"challenge") != 1 {
            return Err(EscrowError::PasskeyChallengeMismatch);
        }

        // Verify exact base64url(expected_challenge)
        let challenge_arr = expected_challenge.to_array();
        let b64 = Self::base64url_encode_32(&challenge_arr);
        let mut needle = [0u8; 57];
        needle[..13].copy_from_slice(b"\"challenge\":\"");
        needle[13..56].copy_from_slice(&b64);
        needle[56] = b'"';
        if Self::count_needle_occurrences(&assertion.client_data_json, &needle) != 1 {
            return Err(EscrowError::PasskeyChallengeMismatch);
        }

        // Standard WebAuthn assertion payload: SHA256(authenticatorData || SHA256(clientDataJSON))
        let client_data_hash = env.crypto().sha256(&assertion.client_data_json);
        let mut signed_data = assertion.authenticator_data.clone();
        signed_data.append(&Bytes::from_slice(env, &client_data_hash.to_array()));
        let message_digest = env.crypto().sha256(&signed_data);

        // Native Soroban secp256r1 / P-256 verification (traps on forged/invalid signature)
        env.crypto()
            .secp256r1_verify(passkey_pubkey, &message_digest, &assertion.signature);

        Ok(())
    }
}

#[contractimpl]
impl ProofPayEscrow {
    /// Atomic v2 constructor — runs inside CreateContractV2 so initialization cannot be front-run.
    pub fn __constructor(
        env: Env,
        admin: Address,
        verifier: Address,
        default_arbiter: Address,
        allowed_tokens: Vec<Address>,
    ) {
        if allowed_tokens.is_empty() || allowed_tokens.len() > 8 {
            panic!("allowed_tokens must contain 1..=8 whitelisted SAC addresses");
        }
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Verifier, &verifier);
        env.storage()
            .instance()
            .set(&DataKey::DefaultArbiter, &default_arbiter);
        env.storage()
            .instance()
            .set(&DataKey::AllowedTokens, &allowed_tokens);
        env.storage().instance().set(&DataKey::BountyCounter, &0u64);
        Self::bump_instance(&env);
    }

    /// Create a bounty and lock whitelisted Stellar Asset Contract (SAC) tokens into escrow
    /// with explicit T (submission), V (review), D (challenge), and R (dispute) timeout bounds.
    #[allow(clippy::too_many_arguments)]
    pub fn create_bounty(
        env: Env,
        maintainer: Address,
        token_address: Address,
        amount: i128,
        repo_ref: String,
        criteria_hash: BytesN<32>,
        submission_window_secs: u64,
        review_window_secs: u64,
        challenge_window_secs: u64,
        dispute_window_secs: u64,
        arbiter: Option<Address>,
        passkey_pubkey_opt: Option<BytesN<65>>,
    ) -> Result<u64, EscrowError> {
        maintainer.require_auth();
        Self::bump_instance(&env);

        if amount <= 0 {
            return Err(EscrowError::InvalidAmount);
        }
        if !Self::is_token_allowed(&env, &token_address) {
            return Err(EscrowError::TokenNotAllowed);
        }
        if repo_ref.is_empty() || repo_ref.len() > MAX_REPO_REF_LEN {
            return Err(EscrowError::InputTooLong);
        }
        if !(MIN_SUBMISSION_WINDOW_SECS..=MAX_SUBMISSION_WINDOW_SECS)
            .contains(&submission_window_secs)
        {
            return Err(EscrowError::InvalidDeadline);
        }
        if !(MIN_REVIEW_WINDOW_SECS..=MAX_REVIEW_WINDOW_SECS).contains(&review_window_secs) {
            return Err(EscrowError::InvalidDeadline);
        }
        if !(MIN_CHALLENGE_WINDOW_SECS..=MAX_CHALLENGE_WINDOW_SECS).contains(&challenge_window_secs)
        {
            return Err(EscrowError::InvalidChallengeWindow);
        }
        if !(MIN_DISPUTE_WINDOW_SECS..=MAX_DISPUTE_WINDOW_SECS).contains(&dispute_window_secs) {
            return Err(EscrowError::InvalidDeadline);
        }
        if let Some(ref pk) = passkey_pubkey_opt {
            if pk.to_array()[0] != 0x04 {
                return Err(EscrowError::InvalidPasskeyFormat);
            }
        }

        let resolved_arbiter: Address = match arbiter {
            Some(addr) => addr,
            None => env
                .storage()
                .instance()
                .get(&DataKey::DefaultArbiter)
                .expect("default_arbiter missing"),
        };

        let now = env.ledger().timestamp();
        let submission_deadline = now
            .checked_add(submission_window_secs)
            .ok_or(EscrowError::ArithmeticOverflow)?;
        let review_deadline = submission_deadline
            .checked_add(review_window_secs)
            .ok_or(EscrowError::ArithmeticOverflow)?;

        // Transfer exact whitelisted SAC tokens into escrow & verify contract received at least `amount`
        let contract_addr = env.current_contract_address();
        let token_client = token::Client::new(&env, &token_address);
        let bal_before = token_client.balance(&contract_addr);
        token_client.transfer(&maintainer, &contract_addr, &amount);
        let bal_after = token_client.balance(&contract_addr);
        let received = bal_after
            .checked_sub(bal_before)
            .ok_or(EscrowError::ArithmeticOverflow)?;
        if received != amount {
            return Err(EscrowError::InvalidAmount);
        }

        let current: u64 = env
            .storage()
            .instance()
            .get(&DataKey::BountyCounter)
            .unwrap_or(0);
        let bounty_id = current
            .checked_add(1)
            .ok_or(EscrowError::ArithmeticOverflow)?;
        env.storage()
            .instance()
            .set(&DataKey::BountyCounter, &bounty_id);

        let passkey_enabled = passkey_pubkey_opt.is_some();

        let bounty = Bounty {
            id: bounty_id,
            maintainer: maintainer.clone(),
            contributor: None,
            arbiter: resolved_arbiter.clone(),
            token_address: token_address.clone(),
            amount,
            repo_ref: repo_ref.clone(),
            criteria_hash: criteria_hash.clone(),
            submission_deadline,
            review_deadline,
            challenge_window_secs,
            challenge_deadline: 0,
            dispute_window_secs,
            dispute_deadline: 0,
            status: BountyStatus::Open,
            pr_ref: String::from_str(&env, ""),
            commit_sha: String::from_str(&env, ""),
            submission_count: 0,
            verdict_score: 0,
            report_sha256: None,
            report_ref: String::from_str(&env, ""),
            claimed_pr_key: None,
            claimed_commit_key: None,
            passkey_pubkey: passkey_pubkey_opt,
            passkey_nonce: 0,
            dispute_reason_hash: None,
            disputed_via_passkey: false,
            resolution_hash: None,
            created_at: now,
            verified_at: 0,
            settled_at: 0,
        };

        Self::save_bounty(&env, &bounty);

        BountyCreated {
            bounty_id,
            maintainer,
            arbiter: resolved_arbiter,
            token_address,
            amount,
            repo_ref,
            criteria_hash,
            submission_deadline,
            review_deadline,
            challenge_window_secs,
            dispute_window_secs,
            passkey_enabled,
            timestamp: now,
        }
        .publish(&env);

        Ok(bounty_id)
    }

    /// Rotate or bind a maintainer's uncompressed 65-byte P-256 Passkey public key.
    /// Allowed ONLY before `VerifiedPassed` (Open, Submitted, VerifiedFailed), increments nonce,
    /// and emits `PasskeyRotated`.
    pub fn rotate_passkey(
        env: Env,
        bounty_id: u64,
        new_passkey_pubkey: BytesN<65>,
    ) -> Result<u64, EscrowError> {
        Self::bump_instance(&env);

        if new_passkey_pubkey.to_array()[0] != 0x04 {
            return Err(EscrowError::InvalidPasskeyFormat);
        }

        let mut bounty = Self::load_bounty(&env, bounty_id)?;
        bounty.maintainer.require_auth();

        match bounty.status {
            BountyStatus::Open | BountyStatus::Submitted | BountyStatus::VerifiedFailed => {}
            _ => return Err(EscrowError::InvalidStateTransition),
        }

        let new_nonce = bounty
            .passkey_nonce
            .checked_add(1)
            .ok_or(EscrowError::ArithmeticOverflow)?;
        bounty.passkey_pubkey = Some(new_passkey_pubkey.clone());
        bounty.passkey_nonce = new_nonce;
        Self::save_bounty(&env, &bounty);

        let pubkey_hash: BytesN<32> = env
            .crypto()
            .sha256(&Bytes::from_slice(&env, &new_passkey_pubkey.to_array()))
            .into();

        PasskeyRotated {
            bounty_id,
            maintainer: bounty.maintainer,
            pubkey_hash,
            new_nonce,
            timestamp: env.ledger().timestamp(),
        }
        .publish(&env);

        Ok(new_nonce)
    }

    /// Contributor submits a PR reference & commit SHA before `submission_deadline` (T).
    /// Supports fresh submission from `Open` and resubmission after `VerifiedFailed`.
    /// Clears stale verdict fields on resubmission.
    pub fn submit_work(
        env: Env,
        bounty_id: u64,
        contributor: Address,
        pr_ref: String,
        commit_sha: String,
    ) -> Result<u32, EscrowError> {
        contributor.require_auth();
        Self::bump_instance(&env);

        if pr_ref.is_empty() || pr_ref.len() > MAX_PR_REF_LEN {
            return Err(EscrowError::InputTooLong);
        }
        if commit_sha.len() < MIN_COMMIT_SHA_LEN || commit_sha.len() > MAX_COMMIT_SHA_LEN {
            return Err(EscrowError::InvalidInput);
        }

        let mut bounty = Self::load_bounty(&env, bounty_id)?;
        match bounty.status {
            BountyStatus::Open | BountyStatus::VerifiedFailed => {}
            _ => return Err(EscrowError::InvalidStateTransition),
        }

        let now = env.ledger().timestamp();
        if now >= bounty.submission_deadline {
            return Err(EscrowError::SubmissionDeadlinePassed);
        }

        let next_round = bounty
            .submission_count
            .checked_add(1)
            .ok_or(EscrowError::ArithmeticOverflow)?;

        bounty.contributor = Some(contributor.clone());
        bounty.pr_ref = pr_ref.clone();
        bounty.commit_sha = commit_sha.clone();
        bounty.submission_count = next_round;
        bounty.status = BountyStatus::Submitted;

        // Clear stale verdict state on resubmission
        bounty.verdict_score = 0;
        bounty.report_sha256 = None;
        bounty.report_ref = String::from_str(&env, "");
        bounty.verified_at = 0;
        bounty.challenge_deadline = 0;

        Self::save_bounty(&env, &bounty);

        WorkSubmitted {
            bounty_id,
            contributor,
            pr_ref,
            commit_sha,
            submission_count: next_round,
            timestamp: now,
        }
        .publish(&env);

        Ok(next_round)
    }

    /// Designated AI Verifier records a round-bound & commit-bound verdict before `review_deadline` (V).
    /// Atomically claims on-chain PR & commit deduplication keys when `passed == true`.
    #[allow(clippy::too_many_arguments)]
    pub fn record_verdict(
        env: Env,
        bounty_id: u64,
        expected_submission_count: u32,
        expected_commit_sha: String,
        passed: bool,
        score: u32,
        report_sha256: BytesN<32>,
        report_ref: String,
        pr_dedup_key: BytesN<32>,
        commit_dedup_key: BytesN<32>,
    ) -> Result<(), EscrowError> {
        Self::bump_instance(&env);

        let verifier: Address = env
            .storage()
            .instance()
            .get(&DataKey::Verifier)
            .expect("verifier missing");
        verifier.require_auth();

        if score > 100 || (passed && score == 0) {
            return Err(EscrowError::InvalidScore);
        }
        if report_ref.is_empty() || report_ref.len() > MAX_REPORT_REF_LEN {
            return Err(EscrowError::InputTooLong);
        }

        let mut bounty = Self::load_bounty(&env, bounty_id)?;
        if bounty.status != BountyStatus::Submitted {
            return Err(EscrowError::InvalidStateTransition);
        }

        let now = env.ledger().timestamp();
        if now >= bounty.review_deadline {
            return Err(EscrowError::ReviewDeadlinePassed);
        }

        if bounty.submission_count != expected_submission_count {
            return Err(EscrowError::StaleVerdictRound);
        }
        if bounty.commit_sha != expected_commit_sha {
            return Err(EscrowError::CommitMismatch);
        }

        if passed {
            let pr_key = DataKey::DedupPr(pr_dedup_key.clone());
            let commit_key = DataKey::DedupCommit(commit_dedup_key.clone());
            if env.storage().persistent().has(&pr_key)
                || env.storage().persistent().has(&commit_key)
            {
                return Err(EscrowError::DuplicateSubmissionClaimed);
            }

            let challenge_deadline = now
                .checked_add(bounty.challenge_window_secs)
                .ok_or(EscrowError::ArithmeticOverflow)?;

            env.storage().persistent().set(&pr_key, &bounty_id);
            Self::bump_persistent(&env, &pr_key);
            env.storage().persistent().set(&commit_key, &bounty_id);
            Self::bump_persistent(&env, &commit_key);

            bounty.status = BountyStatus::VerifiedPassed;
            bounty.challenge_deadline = challenge_deadline;
            bounty.claimed_pr_key = Some(pr_dedup_key);
            bounty.claimed_commit_key = Some(commit_dedup_key);
        } else {
            bounty.status = BountyStatus::VerifiedFailed;
            bounty.challenge_deadline = 0;
        }

        bounty.verdict_score = score;
        bounty.report_sha256 = Some(report_sha256.clone());
        bounty.report_ref = report_ref.clone();
        bounty.verified_at = now;

        Self::save_bounty(&env, &bounty);

        VerdictRecorded {
            bounty_id,
            verifier,
            submission_count: bounty.submission_count,
            commit_sha: bounty.commit_sha,
            passed,
            score,
            report_sha256,
            report_ref,
            challenge_deadline: bounty.challenge_deadline,
            timestamp: now,
        }
        .publish(&env);

        Ok(())
    }

    /// Maintainer disputes an AI-passed verdict while `t < challenge_deadline` (D).
    /// Supports EITHER native Soroban WebAuthn Passkey `secp256r1_verify` (gasless/sponsored)
    /// OR native Stellar `maintainer.require_auth()`.
    pub fn dispute_bounty(
        env: Env,
        bounty_id: u64,
        reason_hash: BytesN<32>,
        webauthn_sig_opt: Option<WebAuthnAssertion>,
    ) -> Result<(), EscrowError> {
        Self::bump_instance(&env);

        let mut bounty = Self::load_bounty(&env, bounty_id)?;
        if bounty.status != BountyStatus::VerifiedPassed {
            return Err(EscrowError::InvalidStateTransition);
        }

        let now = env.ledger().timestamp();
        if now >= bounty.challenge_deadline {
            return Err(EscrowError::ChallengeWindowExpired);
        }

        let via_passkey = match webauthn_sig_opt {
            Some(assertion) => {
                let pubkey = bounty
                    .passkey_pubkey
                    .clone()
                    .ok_or(EscrowError::PasskeyNotConfigured)?;
                let expected_challenge =
                    Self::build_dispute_challenge_v2(&env, &bounty, &reason_hash)?;
                Self::verify_webauthn_secp256r1(&env, &pubkey, &expected_challenge, &assertion)?;
                bounty.passkey_nonce = bounty
                    .passkey_nonce
                    .checked_add(1)
                    .ok_or(EscrowError::ArithmeticOverflow)?;
                true
            }
            None => {
                bounty.maintainer.require_auth();
                false
            }
        };

        let dispute_deadline = now
            .checked_add(bounty.dispute_window_secs)
            .ok_or(EscrowError::ArithmeticOverflow)?;

        bounty.status = BountyStatus::Disputed;
        bounty.dispute_reason_hash = Some(reason_hash.clone());
        bounty.disputed_via_passkey = via_passkey;
        bounty.dispute_deadline = dispute_deadline;

        Self::save_bounty(&env, &bounty);

        BountyDisputed {
            bounty_id,
            maintainer: bounty.maintainer,
            reason_hash,
            via_passkey,
            dispute_deadline,
            timestamp: now,
        }
        .publish(&env);

        Ok(())
    }

    /// Designated Arbiter resolves a disputed bounty while `t < dispute_deadline` (R).
    /// Releases funds to contributor (retaining dedup claim) or refunds maintainer (releasing dedup claim).
    pub fn resolve_dispute(
        env: Env,
        bounty_id: u64,
        release_to_contributor: bool,
        resolution_hash: BytesN<32>,
    ) -> Result<(), EscrowError> {
        Self::bump_instance(&env);

        let mut bounty = Self::load_bounty(&env, bounty_id)?;
        bounty.arbiter.require_auth();

        if bounty.status != BountyStatus::Disputed {
            return Err(EscrowError::InvalidStateTransition);
        }

        let now = env.ledger().timestamp();
        if now >= bounty.dispute_deadline {
            return Err(EscrowError::DisputeDeadlinePassed);
        }

        let recipient = if release_to_contributor {
            bounty
                .contributor
                .clone()
                .ok_or(EscrowError::ContributorMissing)?
        } else {
            bounty.maintainer.clone()
        };

        let token_client = token::Client::new(&env, &bounty.token_address);
        token_client.transfer(&env.current_contract_address(), &recipient, &bounty.amount);

        if release_to_contributor {
            bounty.status = BountyStatus::Released;
            Self::retain_dedup_claims(&env, &bounty);
        } else {
            bounty.status = BountyStatus::Refunded;
            Self::release_dedup_claims(&env, &mut bounty);
        }

        bounty.resolution_hash = Some(resolution_hash.clone());
        bounty.settled_at = now;
        Self::save_bounty(&env, &bounty);

        DisputeResolved {
            bounty_id,
            arbiter: bounty.arbiter,
            release_to_contributor,
            recipient,
            amount: bounty.amount,
            resolution_hash,
            timestamp: now,
        }
        .publish(&env);

        Ok(())
    }

    /// Permissionless payout release once `status == VerifiedPassed` AND `t >= challenge_deadline` (D).
    pub fn finalize_release(env: Env, bounty_id: u64) -> Result<(), EscrowError> {
        Self::bump_instance(&env);

        let mut bounty = Self::load_bounty(&env, bounty_id)?;
        if bounty.status != BountyStatus::VerifiedPassed {
            return Err(EscrowError::InvalidStateTransition);
        }

        let now = env.ledger().timestamp();
        if now < bounty.challenge_deadline {
            return Err(EscrowError::ChallengeWindowNotElapsed);
        }

        let contributor = bounty
            .contributor
            .clone()
            .ok_or(EscrowError::ContributorMissing)?;

        let token_client = token::Client::new(&env, &bounty.token_address);
        token_client.transfer(&env.current_contract_address(), &contributor, &bounty.amount);

        bounty.status = BountyStatus::Released;
        bounty.settled_at = now;
        Self::retain_dedup_claims(&env, &bounty);
        Self::save_bounty(&env, &bounty);

        BountyReleased {
            bounty_id,
            contributor,
            token_address: bounty.token_address,
            amount: bounty.amount,
            timestamp: now,
        }
        .publish(&env);

        Ok(())
    }

    /// Permissionless timeout exit guaranteeing funds can NEVER be permanently locked:
    /// - `Open` or `VerifiedFailed` once `t >= submission_deadline` (T) -> refunds `maintainer`
    /// - `Submitted` once `t >= review_deadline` (V) -> refunds `maintainer`
    /// - `Disputed` once `t >= dispute_deadline` (R) -> conservative fail-safe refund to `maintainer` & releases dedup claim
    pub fn claim_timeout_refund(env: Env, bounty_id: u64) -> Result<(), EscrowError> {
        Self::bump_instance(&env);

        let mut bounty = Self::load_bounty(&env, bounty_id)?;
        let now = env.ledger().timestamp();

        let reason = match bounty.status {
            BountyStatus::Open | BountyStatus::VerifiedFailed => {
                if now < bounty.submission_deadline {
                    return Err(EscrowError::SubmissionDeadlineNotReached);
                }
                String::from_str(&env, "submission_deadline")
            }
            BountyStatus::Submitted => {
                if now < bounty.review_deadline {
                    return Err(EscrowError::ReviewDeadlineNotReached);
                }
                String::from_str(&env, "review_deadline")
            }
            BountyStatus::Disputed => {
                if now < bounty.dispute_deadline {
                    return Err(EscrowError::DisputeDeadlineNotReached);
                }
                Self::release_dedup_claims(&env, &mut bounty);
                String::from_str(&env, "dispute_deadline")
            }
            _ => return Err(EscrowError::InvalidStateTransition),
        };

        let recipient = bounty.maintainer.clone();
        let token_client = token::Client::new(&env, &bounty.token_address);
        token_client.transfer(&env.current_contract_address(), &recipient, &bounty.amount);

        bounty.status = BountyStatus::Refunded;
        bounty.settled_at = now;
        Self::save_bounty(&env, &bounty);

        BountyTimedOut {
            bounty_id,
            recipient,
            token_address: bounty.token_address,
            amount: bounty.amount,
            reason,
            timestamp: now,
        }
        .publish(&env);

        Ok(())
    }

    /// Maintainer cancels an `Open` or `VerifiedFailed` bounty and reclaims escrowed SAC tokens.
    pub fn cancel_bounty(env: Env, bounty_id: u64) -> Result<(), EscrowError> {
        Self::bump_instance(&env);

        let mut bounty = Self::load_bounty(&env, bounty_id)?;
        bounty.maintainer.require_auth();

        match bounty.status {
            BountyStatus::Open | BountyStatus::VerifiedFailed => {}
            _ => return Err(EscrowError::InvalidStateTransition),
        }

        let token_client = token::Client::new(&env, &bounty.token_address);
        token_client.transfer(
            &env.current_contract_address(),
            &bounty.maintainer,
            &bounty.amount,
        );

        let now = env.ledger().timestamp();
        bounty.status = BountyStatus::Cancelled;
        bounty.settled_at = now;
        Self::save_bounty(&env, &bounty);

        BountyCancelled {
            bounty_id,
            maintainer: bounty.maintainer,
            token_address: bounty.token_address,
            amount: bounty.amount,
            timestamp: now,
        }
        .publish(&env);

        Ok(())
    }

    /// Permissionless TTL extension helper for instance & optional bounty entry.
    pub fn bump_ttl(env: Env, bounty_id_opt: Option<u64>) {
        Self::bump_instance(&env);
        if let Some(id) = bounty_id_opt {
            Self::bump_persistent(&env, &DataKey::Bounty(id));
        }
    }

    // -----------------------------------------------------------------------
    // Read-Only Views
    // -----------------------------------------------------------------------

    pub fn get_bounty(env: Env, bounty_id: u64) -> Option<Bounty> {
        env.storage().persistent().get(&DataKey::Bounty(bounty_id))
    }

    pub fn get_bounty_count(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&DataKey::BountyCounter)
            .unwrap_or(0)
    }

    pub fn get_config(env: Env) -> EscrowConfig {
        EscrowConfig {
            version: 2,
            admin: env.storage().instance().get(&DataKey::Admin).unwrap(),
            verifier: env.storage().instance().get(&DataKey::Verifier).unwrap(),
            default_arbiter: env
                .storage()
                .instance()
                .get(&DataKey::DefaultArbiter)
                .unwrap(),
            allowed_tokens: env
                .storage()
                .instance()
                .get(&DataKey::AllowedTokens)
                .unwrap(),
            bounty_count: Self::get_bounty_count(env),
        }
    }

    /// Returns the exact 32-byte canonical v2 challenge hash for WebAuthn P-256 Passkey disputes.
    /// Only available when the bounty is actively in `VerifiedPassed` state.
    pub fn get_dispute_challenge(
        env: Env,
        bounty_id: u64,
        reason_hash: BytesN<32>,
    ) -> Result<BytesN<32>, EscrowError> {
        let bounty = Self::load_bounty(&env, bounty_id)?;
        Self::build_dispute_challenge_v2(&env, &bounty, &reason_hash)
    }

    /// Checks whether a PR dedup key or commit dedup key is currently claimed by another bounty.
    pub fn is_dedup_claimed(
        env: Env,
        pr_dedup_key: BytesN<32>,
        commit_dedup_key: BytesN<32>,
    ) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::DedupPr(pr_dedup_key))
            || env
                .storage()
                .persistent()
                .has(&DataKey::DedupCommit(commit_dedup_key))
    }
}

#[cfg(test)]
mod test;
