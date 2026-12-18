#![cfg(test)]

extern crate std;

use super::*;
use p256::ecdsa::{signature::Signer, Signature, SigningKey};
use rand_core::OsRng;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    vec, Address, Bytes, BytesN, Env, String,
};

struct TestContext<'a> {
    env: Env,
    client: ProofPayEscrowClient<'a>,
    contract_id: Address,
    xlm_id: Address,
    usdc_id: Address,
    xlm: TokenClient<'a>,
    usdc: TokenClient<'a>,
    admin: Address,
    verifier: Address,
    arbiter: Address,
    maintainer: Address,
    contributor: Address,
    contributor2: Address,
}

fn setup<'a>() -> TestContext<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_760_000_000;
    });

    let admin = Address::generate(&env);
    let verifier = Address::generate(&env);
    let arbiter = Address::generate(&env);
    let maintainer = Address::generate(&env);
    let contributor = Address::generate(&env);
    let contributor2 = Address::generate(&env);

    let xlm_admin = Address::generate(&env);
    let xlm_id = env.register_stellar_asset_contract_v2(xlm_admin).address();
    StellarAssetClient::new(&env, &xlm_id).mint(&maintainer, &50_000_000_000);

    let usdc_admin = Address::generate(&env);
    let usdc_id = env.register_stellar_asset_contract_v2(usdc_admin).address();
    StellarAssetClient::new(&env, &usdc_id).mint(&maintainer, &50_000_000_000);

    let allowed = vec![&env, xlm_id.clone(), usdc_id.clone()];
    let contract_id = env.register(ProofPayEscrow, (&admin, &verifier, &arbiter, &allowed));

    let env_clone = env.clone();
    let client = ProofPayEscrowClient::new(&env_clone, &contract_id);
    let xlm = TokenClient::new(&env_clone, &xlm_id);
    let usdc = TokenClient::new(&env_clone, &usdc_id);

    TestContext {
        env,
        client,
        contract_id,
        xlm_id,
        usdc_id,
        xlm,
        usdc,
        admin,
        verifier,
        arbiter,
        maintainer,
        contributor,
        contributor2,
    }
}

fn hash32(env: &Env, seed: u8) -> BytesN<32> {
    BytesN::from_array(env, &[seed; 32])
}

fn generate_p256_passkey(env: &Env) -> (SigningKey, BytesN<65>) {
    let signing_key = SigningKey::random(&mut OsRng);
    let verifying_key = signing_key.verifying_key();
    let encoded = verifying_key.to_encoded_point(false);
    let mut pub_arr = [0u8; 65];
    pub_arr.copy_from_slice(encoded.as_bytes());
    (signing_key, BytesN::from_array(env, &pub_arr))
}

fn base64url_32(bytes: &[u8; 32]) -> std::string::String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = std::vec::Vec::with_capacity(43);
    for chunk in bytes.chunks(3) {
        if chunk.len() == 3 {
            let (b0, b1, b2) = (chunk[0], chunk[1], chunk[2]);
            out.push(TABLE[(b0 >> 2) as usize]);
            out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize]);
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize]);
            out.push(TABLE[(b2 & 0x3f) as usize]);
        } else if chunk.len() == 2 {
            let (b0, b1) = (chunk[0], chunk[1]);
            out.push(TABLE[(b0 >> 2) as usize]);
            out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize]);
            out.push(TABLE[((b1 & 0x0f) << 2) as usize]);
        }
    }
    std::string::String::from_utf8(out).unwrap()
}

fn sign_custom_webauthn(
    env: &Env,
    signing_key: &SigningKey,
    auth_data_raw: &[u8],
    client_json_str: &str,
) -> WebAuthnAssertion {
    let client_data_json = Bytes::from_slice(env, client_json_str.as_bytes());
    let authenticator_data = Bytes::from_slice(env, auth_data_raw);

    let client_hash = env.crypto().sha256(&client_data_json);
    let mut signed_payload = std::vec::Vec::with_capacity(auth_data_raw.len() + 32);
    signed_payload.extend_from_slice(auth_data_raw);
    signed_payload.extend_from_slice(&client_hash.to_array());

    let sig: Signature = signing_key.sign(&signed_payload);
    let normalized = sig.normalize_s().unwrap_or(sig);
    let sig_bytes: [u8; 64] = normalized.to_bytes().into();

    WebAuthnAssertion {
        authenticator_data,
        client_data_json,
        signature: BytesN::from_array(env, &sig_bytes),
    }
}

fn sign_webauthn_challenge(
    env: &Env,
    signing_key: &SigningKey,
    challenge: &BytesN<32>,
    flags: u8,
) -> WebAuthnAssertion {
    let challenge_b64 = base64url_32(&challenge.to_array());
    let client_json = std::format!(
        "{{\"type\":\"webauthn.get\",\"challenge\":\"{}\",\"origin\":\"http://localhost:5174\",\"crossOrigin\":false}}",
        challenge_b64
    );
    let mut auth_data_raw = [0u8; 37];
    auth_data_raw[..32].copy_from_slice(&[0x42u8; 32]);
    auth_data_raw[32] = flags;
    sign_custom_webauthn(env, signing_key, &auth_data_raw, &client_json)
}

fn create_default_bounty(ctx: &TestContext, amount: i128, passkey: Option<BytesN<65>>) -> u64 {
    ctx.client.create_bounty(
        &ctx.maintainer,
        &ctx.xlm_id,
        &amount,
        &String::from_str(&ctx.env, "proofpay-demo/soroban-escrow-sdk#42"),
        &hash32(&ctx.env, 0x11),
        &3600, // T: 1h submission window
        &1800, // V: 30m review window after T
        &180,  // D: 3m challenge window
        &3600, // R: 1h dispute window
        &None,
        &passkey,
    )
}

#[test]
fn test_atomic_constructor_sets_config_and_whitelist() {
    let ctx = setup();
    let cfg = ctx.client.get_config();
    assert_eq!(cfg.version, 2);
    assert_eq!(cfg.admin, ctx.admin);
    assert_eq!(cfg.verifier, ctx.verifier);
    assert_eq!(cfg.default_arbiter, ctx.arbiter);
    assert_eq!(cfg.allowed_tokens.len(), 2);
    assert_eq!(cfg.bounty_count, 0);
}

#[test]
#[should_panic(expected = "allowed_tokens")]
fn test_constructor_rejects_empty_allowed_tokens() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let verifier = Address::generate(&env);
    let arbiter = Address::generate(&env);
    let empty: Vec<Address> = Vec::new(&env);
    env.register(ProofPayEscrow, (&admin, &verifier, &arbiter, &empty));
}

#[test]
fn test_disallowed_token_rejected_and_balances_unchanged() {
    let ctx = setup();
    let rogue_admin = Address::generate(&ctx.env);
    let rogue_token = ctx.env.register_stellar_asset_contract_v2(rogue_admin).address();
    StellarAssetClient::new(&ctx.env, &rogue_token).mint(&ctx.maintainer, &1_000_000_000);

    let res = ctx.client.try_create_bounty(
        &ctx.maintainer,
        &rogue_token,
        &100_000_000,
        &String::from_str(&ctx.env, "org/repo#1"),
        &hash32(&ctx.env, 0x01),
        &3600,
        &1800,
        &60,
        &3600,
        &None,
        &None,
    );
    assert_eq!(res, Err(Ok(EscrowError::TokenNotAllowed)));
    assert_eq!(ctx.client.get_bounty_count(), 0);
    assert_eq!(TokenClient::new(&ctx.env, &rogue_token).balance(&ctx.contract_id), 0);
}

#[test]
fn test_input_validation_bounds_amount_windows_lengths_and_passkey_format() {
    let ctx = setup();
    // Amount <= 0
    assert_eq!(
        ctx.client.try_create_bounty(
            &ctx.maintainer,
            &ctx.xlm_id,
            &0,
            &String::from_str(&ctx.env, "org/repo#1"),
            &hash32(&ctx.env, 1),
            &3600,
            &1800,
            &60,
            &3600,
            &None,
            &None,
        ),
        Err(Ok(EscrowError::InvalidAmount))
    );
    assert_eq!(
        ctx.client.try_create_bounty(
            &ctx.maintainer,
            &ctx.xlm_id,
            &-10,
            &String::from_str(&ctx.env, "org/repo#1"),
            &hash32(&ctx.env, 1),
            &3600,
            &1800,
            &60,
            &3600,
            &None,
            &None,
        ),
        Err(Ok(EscrowError::InvalidAmount))
    );
    // Challenge window < 15s or > 30 days
    assert_eq!(
        ctx.client.try_create_bounty(
            &ctx.maintainer,
            &ctx.xlm_id,
            &100,
            &String::from_str(&ctx.env, "org/repo#1"),
            &hash32(&ctx.env, 1),
            &3600,
            &1800,
            &10,
            &3600,
            &None,
            &None,
        ),
        Err(Ok(EscrowError::InvalidChallengeWindow))
    );
    assert_eq!(
        ctx.client.try_create_bounty(
            &ctx.maintainer,
            &ctx.xlm_id,
            &100,
            &String::from_str(&ctx.env, "org/repo#1"),
            &hash32(&ctx.env, 1),
            &10, // T too short
            &1800,
            &60,
            &3600,
            &None,
            &None,
        ),
        Err(Ok(EscrowError::InvalidDeadline))
    );
    // Bad passkey prefix (not 0x04)
    let mut bad_pk = [0u8; 65];
    bad_pk[0] = 0x02;
    assert_eq!(
        ctx.client.try_create_bounty(
            &ctx.maintainer,
            &ctx.xlm_id,
            &100,
            &String::from_str(&ctx.env, "org/repo#1"),
            &hash32(&ctx.env, 1),
            &3600,
            &1800,
            &60,
            &3600,
            &None,
            &Some(BytesN::from_array(&ctx.env, &bad_pk)),
        ),
        Err(Ok(EscrowError::InvalidPasskeyFormat))
    );
    // Empty repo_ref
    assert_eq!(
        ctx.client.try_create_bounty(
            &ctx.maintainer,
            &ctx.xlm_id,
            &100,
            &String::from_str(&ctx.env, ""),
            &hash32(&ctx.env, 1),
            &3600,
            &1800,
            &60,
            &3600,
            &None,
            &None,
        ),
        Err(Ok(EscrowError::InputTooLong))
    );
}

#[test]
fn test_happy_path_exact_challenge_boundary_d() {
    let ctx = setup();
    let amount = 500_000_000i128;
    let init_m = ctx.xlm.balance(&ctx.maintainer);
    let b_id = create_default_bounty(&ctx, amount, None);

    assert_eq!(ctx.xlm.balance(&ctx.maintainer), init_m - amount);
    assert_eq!(ctx.xlm.balance(&ctx.contract_id), amount);

    let round = ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/proofpay-demo/soroban-escrow-sdk/pull/42"),
        &String::from_str(&ctx.env, "9f4e2a1c7b83d04f"),
    );
    assert_eq!(round, 1);

    ctx.client.record_verdict(
        &b_id,
        &1,
        &String::from_str(&ctx.env, "9f4e2a1c7b83d04f"),
        &true,
        &100,
        &hash32(&ctx.env, 0x22),
        &String::from_str(&ctx.env, "proofpay://reports/1/v1"),
        &hash32(&ctx.env, 0xa1),
        &hash32(&ctx.env, 0xb1),
    );
    let b = ctx.client.get_bounty(&b_id).unwrap();
    let d = b.challenge_deadline;
    assert_eq!(d, 1_760_000_180);

    // t = D - 1: finalize MUST fail
    ctx.env.ledger().with_mut(|li| li.timestamp = d - 1);
    assert_eq!(
        ctx.client.try_finalize_release(&b_id),
        Err(Ok(EscrowError::ChallengeWindowNotElapsed))
    );

    // t = D: dispute MUST fail, finalize MUST succeed
    ctx.env.ledger().with_mut(|li| li.timestamp = d);
    assert_eq!(
        ctx.client.try_dispute_bounty(&b_id, &hash32(&ctx.env, 0x99), &None),
        Err(Ok(EscrowError::ChallengeWindowExpired))
    );

    ctx.client.finalize_release(&b_id);
    assert_eq!(ctx.client.get_bounty(&b_id).unwrap().status, BountyStatus::Released);
    assert_eq!(ctx.xlm.balance(&ctx.contributor), amount);
    assert_eq!(ctx.xlm.balance(&ctx.contract_id), 0);

    // Double finalize rejected
    assert_eq!(
        ctx.client.try_finalize_release(&b_id),
        Err(Ok(EscrowError::InvalidStateTransition))
    );
}

#[test]
fn test_failed_verdict_clears_state_on_resubmit_and_never_claims_dedup() {
    let ctx = setup();
    let b_id = create_default_bounty(&ctx, 200_000_000, None);
    let pr_key = hash32(&ctx.env, 0xc1);
    let sha_key = hash32(&ctx.env, 0xd1);

    ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/1"),
        &String::from_str(&ctx.env, "bad0001deadbeef"),
    );
    ctx.client.record_verdict(
        &b_id,
        &1,
        &String::from_str(&ctx.env, "bad0001deadbeef"),
        &false,
        &0,
        &hash32(&ctx.env, 0x44),
        &String::from_str(&ctx.env, "proofpay://reports/1/v1"),
        &pr_key,
        &sha_key,
    );

    // Failed verdict must NOT claim dedup keys
    assert!(!ctx.client.is_dedup_claimed(&pr_key, &sha_key));
    let failed = ctx.client.get_bounty(&b_id).unwrap();
    assert_eq!(failed.status, BountyStatus::VerifiedFailed);
    assert!(failed.report_sha256.is_some());

    // Resubmit by another contributor clears stale verdict fields
    let r2 = ctx.client.submit_work(
        &b_id,
        &ctx.contributor2,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/2"),
        &String::from_str(&ctx.env, "good0002cafe123"),
    );
    assert_eq!(r2, 2);
    let resub = ctx.client.get_bounty(&b_id).unwrap();
    assert_eq!(resub.status, BountyStatus::Submitted);
    assert_eq!(resub.verdict_score, 0);
    assert_eq!(resub.report_sha256, None);
    assert_eq!(resub.verified_at, 0);
}

#[test]
fn test_record_verdict_rejects_stale_round_commit_mismatch_and_zero_score_pass() {
    let ctx = setup();
    let b_id = create_default_bounty(&ctx, 100_000_000, None);

    ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/1"),
        &String::from_str(&ctx.env, "aaaa1111bbbb2222"),
    );

    // Zero score + passed=true rejected
    assert_eq!(
        ctx.client.try_record_verdict(
            &b_id,
            &1,
            &String::from_str(&ctx.env, "aaaa1111bbbb2222"),
            &true,
            &0,
            &hash32(&ctx.env, 1),
            &String::from_str(&ctx.env, "proofpay://r/1/v1"),
            &hash32(&ctx.env, 2),
            &hash32(&ctx.env, 3),
        ),
        Err(Ok(EscrowError::InvalidScore))
    );

    // Score > 100 rejected
    assert_eq!(
        ctx.client.try_record_verdict(
            &b_id,
            &1,
            &String::from_str(&ctx.env, "aaaa1111bbbb2222"),
            &true,
            &101,
            &hash32(&ctx.env, 1),
            &String::from_str(&ctx.env, "proofpay://r/1/v1"),
            &hash32(&ctx.env, 2),
            &hash32(&ctx.env, 3),
        ),
        Err(Ok(EscrowError::InvalidScore))
    );

    // Wrong round rejected
    assert_eq!(
        ctx.client.try_record_verdict(
            &b_id,
            &2,
            &String::from_str(&ctx.env, "aaaa1111bbbb2222"),
            &true,
            &95,
            &hash32(&ctx.env, 1),
            &String::from_str(&ctx.env, "proofpay://r/1/v1"),
            &hash32(&ctx.env, 2),
            &hash32(&ctx.env, 3),
        ),
        Err(Ok(EscrowError::StaleVerdictRound))
    );

    // Commit SHA mismatch rejected
    assert_eq!(
        ctx.client.try_record_verdict(
            &b_id,
            &1,
            &String::from_str(&ctx.env, "cccc3333dddd4444"),
            &true,
            &95,
            &hash32(&ctx.env, 1),
            &String::from_str(&ctx.env, "proofpay://r/1/v1"),
            &hash32(&ctx.env, 2),
            &hash32(&ctx.env, 3),
        ),
        Err(Ok(EscrowError::CommitMismatch))
    );
}

#[test]
fn test_onchain_dedup_blocks_duplicate_pr_or_commit_and_releases_on_refund() {
    let ctx = setup();
    let b1 = create_default_bounty(&ctx, 100_000_000, None);
    let b2 = create_default_bounty(&ctx, 100_000_000, None);

    let pr_key = hash32(&ctx.env, 0xaa);
    let sha_key = hash32(&ctx.env, 0xbb);
    let other_key = hash32(&ctx.env, 0xcc);

    ctx.client.submit_work(
        &b1,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/42"),
        &String::from_str(&ctx.env, "1234567890abcdef"),
    );
    ctx.client.record_verdict(
        &b1,
        &1,
        &String::from_str(&ctx.env, "1234567890abcdef"),
        &true,
        &100,
        &hash32(&ctx.env, 1),
        &String::from_str(&ctx.env, "proofpay://r/1/v1"),
        &pr_key,
        &sha_key,
    );
    assert!(ctx.client.is_dedup_claimed(&pr_key, &other_key));
    assert!(ctx.client.is_dedup_claimed(&other_key, &sha_key));

    // Bounty #2 trying to pass with same PR key OR same commit key MUST fail!
    ctx.client.submit_work(
        &b2,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/42"),
        &String::from_str(&ctx.env, "9999999999abcdef"),
    );
    assert_eq!(
        ctx.client.try_record_verdict(
            &b2,
            &1,
            &String::from_str(&ctx.env, "9999999999abcdef"),
            &true,
            &100,
            &hash32(&ctx.env, 2),
            &String::from_str(&ctx.env, "proofpay://r/2/v1"),
            &pr_key,
            &other_key,
        ),
        Err(Ok(EscrowError::DuplicateSubmissionClaimed))
    );
    assert_eq!(
        ctx.client.try_record_verdict(
            &b2,
            &1,
            &String::from_str(&ctx.env, "9999999999abcdef"),
            &true,
            &100,
            &hash32(&ctx.env, 2),
            &String::from_str(&ctx.env, "proofpay://r/2/v1"),
            &other_key,
            &sha_key,
        ),
        Err(Ok(EscrowError::DuplicateSubmissionClaimed))
    );

    // If Bounty #1 is disputed and refunded to maintainer, dedup keys are released!
    ctx.client.dispute_bounty(&b1, &hash32(&ctx.env, 0x55), &None);
    ctx.client.resolve_dispute(&b1, &false, &hash32(&ctx.env, 0x66));
    assert!(!ctx.client.is_dedup_claimed(&pr_key, &sha_key));

    // Now Bounty #2 can claim them cleanly
    ctx.client.record_verdict(
        &b2,
        &1,
        &String::from_str(&ctx.env, "9999999999abcdef"),
        &true,
        &100,
        &hash32(&ctx.env, 2),
        &String::from_str(&ctx.env, "proofpay://r/2/v1"),
        &pr_key,
        &sha_key,
    );
    assert_eq!(ctx.client.get_bounty(&b2).unwrap().status, BountyStatus::VerifiedPassed);
}

#[test]
fn test_submission_deadline_t_exact_boundary_and_timeout_refund() {
    let ctx = setup();
    let amount = 300_000_000i128;
    let init_m = ctx.xlm.balance(&ctx.maintainer);
    let b_id = create_default_bounty(&ctx, amount, None);
    let t = ctx.client.get_bounty(&b_id).unwrap().submission_deadline;

    // t = T - 1: timeout refund MUST fail
    ctx.env.ledger().with_mut(|li| li.timestamp = t - 1);
    assert_eq!(
        ctx.client.try_claim_timeout_refund(&b_id),
        Err(Ok(EscrowError::SubmissionDeadlineNotReached))
    );

    // t = T: submit_work MUST fail, permissionless claim_timeout_refund MUST succeed
    ctx.env.ledger().with_mut(|li| li.timestamp = t);
    assert_eq!(
        ctx.client.try_submit_work(
            &b_id,
            &ctx.contributor,
            &String::from_str(&ctx.env, "https://github.com/org/repo/pull/9"),
            &String::from_str(&ctx.env, "1234567890ab"),
        ),
        Err(Ok(EscrowError::SubmissionDeadlinePassed))
    );

    ctx.env.set_auths(&[]); // Permissionless!
    ctx.client.claim_timeout_refund(&b_id);
    assert_eq!(ctx.client.get_bounty(&b_id).unwrap().status, BountyStatus::Refunded);
    assert_eq!(ctx.xlm.balance(&ctx.maintainer), init_m);
}

#[test]
fn test_review_deadline_v_exact_boundary_and_timeout_refund() {
    let ctx = setup();
    let amount = 250_000_000i128;
    let init_m = ctx.xlm.balance(&ctx.maintainer);
    let b_id = create_default_bounty(&ctx, amount, None);
    let v = ctx.client.get_bounty(&b_id).unwrap().review_deadline;

    ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/5"),
        &String::from_str(&ctx.env, "deadbeef1234"),
    );

    // t = V - 1: timeout refund fails
    ctx.env.ledger().with_mut(|li| li.timestamp = v - 1);
    assert_eq!(
        ctx.client.try_claim_timeout_refund(&b_id),
        Err(Ok(EscrowError::ReviewDeadlineNotReached))
    );

    // t = V: record_verdict fails, permissionless timeout refund succeeds
    ctx.env.ledger().with_mut(|li| li.timestamp = v);
    assert_eq!(
        ctx.client.try_record_verdict(
            &b_id,
            &1,
            &String::from_str(&ctx.env, "deadbeef1234"),
            &true,
            &95,
            &hash32(&ctx.env, 1),
            &String::from_str(&ctx.env, "proofpay://r/1/v1"),
            &hash32(&ctx.env, 2),
            &hash32(&ctx.env, 3),
        ),
        Err(Ok(EscrowError::ReviewDeadlinePassed))
    );

    ctx.env.set_auths(&[]);
    ctx.client.claim_timeout_refund(&b_id);
    assert_eq!(ctx.client.get_bounty(&b_id).unwrap().status, BountyStatus::Refunded);
    assert_eq!(ctx.xlm.balance(&ctx.maintainer), init_m);
}

#[test]
fn test_dispute_deadline_r_exact_boundary_and_timeout_refund_releases_dedup() {
    let ctx = setup();
    let amount = 350_000_000i128;
    let init_m = ctx.xlm.balance(&ctx.maintainer);
    let b_id = create_default_bounty(&ctx, amount, None);
    let pr_key = hash32(&ctx.env, 0xe1);
    let sha_key = hash32(&ctx.env, 0xe2);

    ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/7"),
        &String::from_str(&ctx.env, "cafe12345678"),
    );
    ctx.client.record_verdict(
        &b_id,
        &1,
        &String::from_str(&ctx.env, "cafe12345678"),
        &true,
        &90,
        &hash32(&ctx.env, 1),
        &String::from_str(&ctx.env, "proofpay://r/1/v1"),
        &pr_key,
        &sha_key,
    );
    ctx.client.dispute_bounty(&b_id, &hash32(&ctx.env, 0x33), &None);
    let r = ctx.client.get_bounty(&b_id).unwrap().dispute_deadline;

    // t = R - 1: timeout refund fails
    ctx.env.ledger().with_mut(|li| li.timestamp = r - 1);
    assert_eq!(
        ctx.client.try_claim_timeout_refund(&b_id),
        Err(Ok(EscrowError::DisputeDeadlineNotReached))
    );

    // t = R: arbiter resolve fails, permissionless timeout refund succeeds & releases dedup
    ctx.env.ledger().with_mut(|li| li.timestamp = r);
    assert_eq!(
        ctx.client.try_resolve_dispute(&b_id, &true, &hash32(&ctx.env, 0x44)),
        Err(Ok(EscrowError::DisputeDeadlinePassed))
    );

    ctx.env.set_auths(&[]);
    ctx.client.claim_timeout_refund(&b_id);
    assert_eq!(ctx.client.get_bounty(&b_id).unwrap().status, BountyStatus::Refunded);
    assert_eq!(ctx.xlm.balance(&ctx.maintainer), init_m);
    assert!(!ctx.client.is_dedup_claimed(&pr_key, &sha_key));
}

#[test]
fn test_verified_passed_immune_to_t_and_v_timeout_refunds() {
    let ctx = setup();
    let b_id = create_default_bounty(&ctx, 100_000_000, None);
    let v = ctx.client.get_bounty(&b_id).unwrap().review_deadline;

    ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/8"),
        &String::from_str(&ctx.env, "abcd12345678"),
    );
    ctx.client.record_verdict(
        &b_id,
        &1,
        &String::from_str(&ctx.env, "abcd12345678"),
        &true,
        &100,
        &hash32(&ctx.env, 1),
        &String::from_str(&ctx.env, "proofpay://r/1/v1"),
        &hash32(&ctx.env, 2),
        &hash32(&ctx.env, 3),
    );

    // Even well past V, VerifiedPassed CANNOT be timeout-refunded — it belongs to contributor via finalize_release
    ctx.env.ledger().with_mut(|li| li.timestamp = v + 10_000);
    assert_eq!(
        ctx.client.try_claim_timeout_refund(&b_id),
        Err(Ok(EscrowError::InvalidStateTransition))
    );
    ctx.client.finalize_release(&b_id);
    assert_eq!(ctx.client.get_bounty(&b_id).unwrap().status, BountyStatus::Released);
}

#[test]
fn test_passkey_v2_valid_dispute_without_stellar_auth_and_arbiter_release() {
    let ctx = setup();
    let (sk, pk) = generate_p256_passkey(&ctx.env);
    let amount = 400_000_000i128;
    let b_id = create_default_bounty(&ctx, amount, Some(pk));

    ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/77"),
        &String::from_str(&ctx.env, "c0ffee778899"),
    );
    ctx.client.record_verdict(
        &b_id,
        &1,
        &String::from_str(&ctx.env, "c0ffee778899"),
        &true,
        &95,
        &hash32(&ctx.env, 0x78),
        &String::from_str(&ctx.env, "proofpay://reports/77/v1"),
        &hash32(&ctx.env, 0x79),
        &hash32(&ctx.env, 0x7a),
    );

    let reason_hash = hash32(&ctx.env, 0x99);
    let challenge = ctx.client.get_dispute_challenge(&b_id, &reason_hash);
    let valid_assertion = sign_webauthn_challenge(&ctx.env, &sk, &challenge, 0x05);

    // ZERO Stellar auths: native Soroban secp256r1_verify authorizes Alice gaslessly!
    ctx.env.set_auths(&[]);
    ctx.client
        .dispute_bounty(&b_id, &reason_hash, &Some(valid_assertion));

    let disputed = ctx.client.get_bounty(&b_id).unwrap();
    assert_eq!(disputed.status, BountyStatus::Disputed);
    assert!(disputed.disputed_via_passkey);
    assert_eq!(disputed.passkey_nonce, 1);

    // Finalize release stays blocked while Disputed even past D
    ctx.env.ledger().with_mut(|li| li.timestamp = disputed.challenge_deadline + 50);
    assert_eq!(
        ctx.client.try_finalize_release(&b_id),
        Err(Ok(EscrowError::InvalidStateTransition))
    );

    // Arbiter releases to contributor
    ctx.env.mock_all_auths();
    ctx.client.resolve_dispute(&b_id, &true, &hash32(&ctx.env, 0xbb));
    assert_eq!(ctx.client.get_bounty(&b_id).unwrap().status, BountyStatus::Released);
    assert_eq!(ctx.xlm.balance(&ctx.contributor), amount);
}

#[test]
fn test_passkey_v2_rejects_short_authdata_missing_up_bad_type_wrong_and_duplicate_challenge() {
    let ctx = setup();
    let (sk, pk) = generate_p256_passkey(&ctx.env);
    let b_id = create_default_bounty(&ctx, 200_000_000, Some(pk));

    ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/78"),
        &String::from_str(&ctx.env, "face7890abcd"),
    );
    ctx.client.record_verdict(
        &b_id,
        &1,
        &String::from_str(&ctx.env, "face7890abcd"),
        &true,
        &90,
        &hash32(&ctx.env, 0x11),
        &String::from_str(&ctx.env, "proofpay://r/78/v1"),
        &hash32(&ctx.env, 0x12),
        &hash32(&ctx.env, 0x13),
    );

    let reason_hash = hash32(&ctx.env, 0x22);
    let challenge = ctx.client.get_dispute_challenge(&b_id, &reason_hash);
    let b64 = base64url_32(&challenge.to_array());

    // 1. Short authenticatorData (< 37 bytes)
    let short_auth = sign_custom_webauthn(
        &ctx.env,
        &sk,
        &[0x05u8; 32],
        &std::format!("{{\"type\":\"webauthn.get\",\"challenge\":\"{}\"}}", b64),
    );
    assert_eq!(
        ctx.client.try_dispute_bounty(&b_id, &reason_hash, &Some(short_auth)),
        Err(Ok(EscrowError::PasskeyUserPresenceMissing))
    );

    // 2. Missing UP flag (0x00)
    let no_up = sign_webauthn_challenge(&ctx.env, &sk, &challenge, 0x00);
    assert_eq!(
        ctx.client.try_dispute_bounty(&b_id, &reason_hash, &Some(no_up)),
        Err(Ok(EscrowError::PasskeyUserPresenceMissing))
    );

    // 3. Wrong type (webauthn.create instead of webauthn.get)
    let mut auth37 = [0x11u8; 37];
    auth37[32] = 0x05;
    let bad_type = sign_custom_webauthn(
        &ctx.env,
        &sk,
        &auth37,
        &std::format!("{{\"type\":\"webauthn.create\",\"challenge\":\"{}\"}}", b64),
    );
    assert_eq!(
        ctx.client.try_dispute_bounty(&b_id, &reason_hash, &Some(bad_type)),
        Err(Ok(EscrowError::PasskeyInvalidClientData))
    );

    // 4. Duplicate/nested challenge field rejected
    let dup_chal = sign_custom_webauthn(
        &ctx.env,
        &sk,
        &auth37,
        &std::format!(
            "{{\"type\":\"webauthn.get\",\"challenge\":\"{}\",\"note\":\"\\\"challenge\\\":\\\"fake\\\"\"}}",
            b64
        ),
    );
    assert_eq!(
        ctx.client.try_dispute_bounty(&b_id, &reason_hash, &Some(dup_chal)),
        Err(Ok(EscrowError::PasskeyChallengeMismatch))
    );

    // 5. Wrong challenge
    let wrong_chal = sign_webauthn_challenge(&ctx.env, &sk, &hash32(&ctx.env, 0xee), 0x05);
    assert_eq!(
        ctx.client.try_dispute_bounty(&b_id, &reason_hash, &Some(wrong_chal)),
        Err(Ok(EscrowError::PasskeyChallengeMismatch))
    );

    // Nonce MUST remain 0 after all failed attempts
    assert_eq!(ctx.client.get_bounty(&b_id).unwrap().passkey_nonce, 0);
}

#[test]
#[should_panic]
fn test_passkey_v2_forged_key_traps_on_secp256r1_verify() {
    let ctx = setup();
    let (_real_sk, real_pk) = generate_p256_passkey(&ctx.env);
    let (attacker_sk, _attacker_pk) = generate_p256_passkey(&ctx.env);
    let b_id = create_default_bounty(&ctx, 200_000_000, Some(real_pk));

    ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/88"),
        &String::from_str(&ctx.env, "abcd88881111"),
    );
    ctx.client.record_verdict(
        &b_id,
        &1,
        &String::from_str(&ctx.env, "abcd88881111"),
        &true,
        &91,
        &hash32(&ctx.env, 0x89),
        &String::from_str(&ctx.env, "proofpay://r/88/v1"),
        &hash32(&ctx.env, 0x8a),
        &hash32(&ctx.env, 0x8b),
    );

    let reason_hash = hash32(&ctx.env, 0x90);
    let challenge = ctx.client.get_dispute_challenge(&b_id, &reason_hash);
    let forged = sign_webauthn_challenge(&ctx.env, &attacker_sk, &challenge, 0x05);

    ctx.env.set_auths(&[]);
    ctx.client.dispute_bounty(&b_id, &reason_hash, &Some(forged));
}

#[test]
fn test_passkey_v2_cross_reason_and_cross_bounty_challenges_rejected() {
    let ctx = setup();
    let (sk, pk) = generate_p256_passkey(&ctx.env);
    let b1 = create_default_bounty(&ctx, 100_000_000, Some(pk.clone()));
    let b2 = create_default_bounty(&ctx, 100_000_000, Some(pk));

    for (id, sha, k1, k2) in [
        (b1, "11111111aaaa", 1u8, 2u8),
        (b2, "22222222bbbb", 3u8, 4u8),
    ] {
        ctx.client.submit_work(
            &id,
            &ctx.contributor,
            &String::from_str(&ctx.env, "https://github.com/org/repo/pull/1"),
            &String::from_str(&ctx.env, sha),
        );
        ctx.client.record_verdict(
            &id,
            &1,
            &String::from_str(&ctx.env, sha),
            &true,
            &95,
            &hash32(&ctx.env, k1),
            &String::from_str(&ctx.env, "proofpay://r/v1"),
            &hash32(&ctx.env, k1 + 10),
            &hash32(&ctx.env, k2 + 20),
        );
    }

    let r1 = hash32(&ctx.env, 0xaa);
    let r2 = hash32(&ctx.env, 0xbb);
    let chal_b1_r1 = ctx.client.get_dispute_challenge(&b1, &r1);
    let assertion_b1_r1 = sign_webauthn_challenge(&ctx.env, &sk, &chal_b1_r1, 0x05);

    // Same bounty, different reason -> rejected!
    assert_eq!(
        ctx.client.try_dispute_bounty(&b1, &r2, &Some(assertion_b1_r1.clone())),
        Err(Ok(EscrowError::PasskeyChallengeMismatch))
    );
    // Different bounty, same reason -> rejected!
    assert_eq!(
        ctx.client.try_dispute_bounty(&b2, &r1, &Some(assertion_b1_r1)),
        Err(Ok(EscrowError::PasskeyChallengeMismatch))
    );
}

#[test]
fn test_rotate_passkey_allowed_states_nonce_bump_and_blocks_after_verified_passed() {
    let ctx = setup();
    let (_sk1, pk1) = generate_p256_passkey(&ctx.env);
    let (sk2, pk2) = generate_p256_passkey(&ctx.env);
    let b_id = create_default_bounty(&ctx, 100_000_000, Some(pk1));

    // Rotate in Open state -> nonce becomes 1
    let new_nonce = ctx.client.rotate_passkey(&b_id, &pk2);
    assert_eq!(new_nonce, 1);
    assert_eq!(ctx.client.get_bounty(&b_id).unwrap().passkey_nonce, 1);

    ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/30"),
        &String::from_str(&ctx.env, "30303030abcd"),
    );
    ctx.client.record_verdict(
        &b_id,
        &1,
        &String::from_str(&ctx.env, "30303030abcd"),
        &true,
        &98,
        &hash32(&ctx.env, 30),
        &String::from_str(&ctx.env, "proofpay://r/30/v1"),
        &hash32(&ctx.env, 31),
        &hash32(&ctx.env, 32),
    );

    // Rotate MUST be rejected once VerifiedPassed
    assert_eq!(
        ctx.client.try_rotate_passkey(&b_id, &pk2),
        Err(Ok(EscrowError::InvalidStateTransition))
    );

    // New rotated key signs valid dispute with nonce=1
    let reason = hash32(&ctx.env, 33);
    let chal = ctx.client.get_dispute_challenge(&b_id, &reason);
    let sig = sign_webauthn_challenge(&ctx.env, &sk2, &chal, 0x05);
    ctx.env.set_auths(&[]);
    ctx.client.dispute_bounty(&b_id, &reason, &Some(sig));
    assert_eq!(ctx.client.get_bounty(&b_id).unwrap().passkey_nonce, 2);
}

#[test]
fn test_get_dispute_challenge_rejects_non_verified_passed_state() {
    let ctx = setup();
    let b_id = create_default_bounty(&ctx, 100_000_000, None);
    assert_eq!(
        ctx.client.try_get_dispute_challenge(&b_id, &hash32(&ctx.env, 1)),
        Err(Ok(EscrowError::InvalidChallengeContext))
    );
}

#[test]
fn test_arbiter_refund_and_stellar_auth_dispute() {
    let ctx = setup();
    let amount = 300_000_000i128;
    let init_m = ctx.xlm.balance(&ctx.maintainer);
    let b_id = create_default_bounty(&ctx, amount, None);

    ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/55"),
        &String::from_str(&ctx.env, "55555555abcd"),
    );
    ctx.client.record_verdict(
        &b_id,
        &1,
        &String::from_str(&ctx.env, "55555555abcd"),
        &true,
        &85,
        &hash32(&ctx.env, 56),
        &String::from_str(&ctx.env, "proofpay://r/55/v1"),
        &hash32(&ctx.env, 57),
        &hash32(&ctx.env, 58),
    );

    // Native Stellar auth dispute (no passkey)
    ctx.client.dispute_bounty(&b_id, &hash32(&ctx.env, 59), &None);
    let d = ctx.client.get_bounty(&b_id).unwrap();
    assert_eq!(d.status, BountyStatus::Disputed);
    assert!(!d.disputed_via_passkey);

    // Arbiter refunds maintainer
    ctx.client.resolve_dispute(&b_id, &false, &hash32(&ctx.env, 60));
    assert_eq!(ctx.client.get_bounty(&b_id).unwrap().status, BountyStatus::Refunded);
    assert_eq!(ctx.xlm.balance(&ctx.maintainer), init_m);
    assert_eq!(ctx.xlm.balance(&ctx.contributor), 0);
}

#[test]
fn test_cancel_bounty_from_open_and_verified_failed_blocks_subsequent_submit() {
    let ctx = setup();
    let init_m = ctx.xlm.balance(&ctx.maintainer);
    let b1 = create_default_bounty(&ctx, 150_000_000, None);
    ctx.client.cancel_bounty(&b1);
    assert_eq!(ctx.client.get_bounty(&b1).unwrap().status, BountyStatus::Cancelled);
    assert_eq!(
        ctx.client.try_submit_work(
            &b1,
            &ctx.contributor,
            &String::from_str(&ctx.env, "https://github.com/org/repo/pull/1"),
            &String::from_str(&ctx.env, "1234567890ab"),
        ),
        Err(Ok(EscrowError::InvalidStateTransition))
    );

    // Also allowed from VerifiedFailed
    let b2 = create_default_bounty(&ctx, 150_000_000, None);
    ctx.client.submit_work(
        &b2,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/2"),
        &String::from_str(&ctx.env, "2234567890ab"),
    );
    ctx.client.record_verdict(
        &b2,
        &1,
        &String::from_str(&ctx.env, "2234567890ab"),
        &false,
        &10,
        &hash32(&ctx.env, 1),
        &String::from_str(&ctx.env, "proofpay://r/2/v1"),
        &hash32(&ctx.env, 2),
        &hash32(&ctx.env, 3),
    );
    ctx.client.cancel_bounty(&b2);
    assert_eq!(ctx.client.get_bounty(&b2).unwrap().status, BountyStatus::Cancelled);
    assert_eq!(ctx.xlm.balance(&ctx.maintainer), init_m);
}

#[test]
#[should_panic]
fn test_unauthorized_verifier_rejected() {
    let ctx = setup();
    let b_id = create_default_bounty(&ctx, 100_000_000, None);
    ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/1"),
        &String::from_str(&ctx.env, "deadbeef1234"),
    );

    ctx.env.set_auths(&[]);
    ctx.client.record_verdict(
        &b_id,
        &1,
        &String::from_str(&ctx.env, "deadbeef1234"),
        &true,
        &100,
        &hash32(&ctx.env, 1),
        &String::from_str(&ctx.env, "proofpay://forged"),
        &hash32(&ctx.env, 2),
        &hash32(&ctx.env, 3),
    );
}

#[test]
#[should_panic]
fn test_unauthorized_arbiter_rejected() {
    let ctx = setup();
    let b_id = create_default_bounty(&ctx, 100_000_000, None);
    ctx.client.submit_work(
        &b_id,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/org/repo/pull/1"),
        &String::from_str(&ctx.env, "deadbeef5678"),
    );
    ctx.client.record_verdict(
        &b_id,
        &1,
        &String::from_str(&ctx.env, "deadbeef5678"),
        &true,
        &90,
        &hash32(&ctx.env, 1),
        &String::from_str(&ctx.env, "proofpay://r/1"),
        &hash32(&ctx.env, 2),
        &hash32(&ctx.env, 3),
    );
    ctx.client.dispute_bounty(&b_id, &hash32(&ctx.env, 4), &None);

    ctx.env.set_auths(&[]);
    ctx.client.resolve_dispute(&b_id, &true, &hash32(&ctx.env, 5));
}

#[test]
fn test_multi_asset_token_conservation_invariant_across_interleaved_bounties() {
    let ctx = setup();
    let init_xlm = ctx.xlm.balance(&ctx.maintainer);
    let init_usdc = ctx.usdc.balance(&ctx.maintainer);

    // Interleave 2 XLM + 2 USDC bounties with different terminal outcomes
    let x1 = create_default_bounty(&ctx, 100_000_000, None); // Released
    let u1 = ctx.client.create_bounty(
        &ctx.maintainer,
        &ctx.usdc_id,
        &250_000_000,
        &String::from_str(&ctx.env, "proofpay-demo/soroban-indexer#19"),
        &hash32(&ctx.env, 21),
        &3600,
        &1800,
        &60,
        &3600,
        &None,
        &None,
    ); // Released
    let x2 = create_default_bounty(&ctx, 75_000_000, None); // Cancelled
    let u2 = ctx.client.create_bounty(
        &ctx.maintainer,
        &ctx.usdc_id,
        &125_000_000,
        &String::from_str(&ctx.env, "proofpay-demo/soroban-indexer#20"),
        &hash32(&ctx.env, 22),
        &3600,
        &1800,
        &60,
        &3600,
        &None,
        &None,
    ); // Remains Open

    // Settle x1 -> Released to contributor
    ctx.client.submit_work(
        &x1,
        &ctx.contributor,
        &String::from_str(&ctx.env, "https://github.com/proofpay-demo/soroban-escrow-sdk/pull/1"),
        &String::from_str(&ctx.env, "1111aaaa2222"),
    );
    ctx.client.record_verdict(
        &x1,
        &1,
        &String::from_str(&ctx.env, "1111aaaa2222"),
        &true,
        &100,
        &hash32(&ctx.env, 1),
        &String::from_str(&ctx.env, "proofpay://x1"),
        &hash32(&ctx.env, 101),
        &hash32(&ctx.env, 102),
    );
    // Cancel x2 -> Refunded to maintainer
    ctx.client.cancel_bounty(&x2);

    // Settle u1 -> Released to contributor2
    ctx.client.submit_work(
        &u1,
        &ctx.contributor2,
        &String::from_str(&ctx.env, "https://github.com/proofpay-demo/soroban-indexer/pull/2"),
        &String::from_str(&ctx.env, "3333bbbb4444"),
    );
    ctx.client.record_verdict(
        &u1,
        &1,
        &String::from_str(&ctx.env, "3333bbbb4444"),
        &true,
        &100,
        &hash32(&ctx.env, 2),
        &String::from_str(&ctx.env, "proofpay://u1"),
        &hash32(&ctx.env, 103),
        &hash32(&ctx.env, 104),
    );

    ctx.env.ledger().with_mut(|li| li.timestamp += 300);
    ctx.client.finalize_release(&x1);
    ctx.client.finalize_release(&u1);

    // Strict token conservation check per asset:
    // total_locked == escrow_remaining + paid_out + refunded_or_cancelled
    assert_eq!(ctx.xlm.balance(&ctx.contract_id), 0);
    assert_eq!(ctx.xlm.balance(&ctx.contributor), 100_000_000);
    assert_eq!(ctx.xlm.balance(&ctx.maintainer), init_xlm - 100_000_000);

    assert_eq!(ctx.usdc.balance(&ctx.contract_id), 125_000_000); // u2 still open
    assert_eq!(ctx.usdc.balance(&ctx.contributor2), 250_000_000);
    assert_eq!(ctx.usdc.balance(&ctx.maintainer), init_usdc - 375_000_000);
    assert_eq!(ctx.client.get_bounty(&u2).unwrap().status, BountyStatus::Open);

    // Permissionless bump_ttl smoke check
    ctx.client.bump_ttl(&Some(u2));
}
