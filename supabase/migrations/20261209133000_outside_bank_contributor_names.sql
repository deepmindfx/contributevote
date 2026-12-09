-- Migration: 20261209133000_outside_bank_contributor_names.sql
-- Purpose:
--   1. Outside bank-transfer contributions (made directly to a group's virtual account without registering)
--      should NOT be marked anonymous by default — they should display the bank sender's name to the
--      creator, group members, and public viewers. Only in-app contributors who explicitly choose
--      "Contribute anonymously" should appear as "Anonymous".
--   2. Update get_group_contributors_safe so non-creator members also see the bank sender name
--      for non-anonymous bank_transfer contributions.
--   3. Backfill existing unassigned bank_transfer contributor rows (user_id IS NULL) to anonymous = false.

BEGIN;

CREATE OR REPLACE FUNCTION public.service_record_outside_group_payment(
  p_group_id uuid,
  p_reference text,
  p_amount numeric,
  p_sender_name text,
  p_sender_bank text,
  p_metadata jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_group public.contribution_groups%ROWTYPE;
  v_creator uuid;
  v_tx uuid;
  v_risk text;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount,2) OR nullif(trim(p_reference),'') IS NULL THEN
    RAISE EXCEPTION 'A confirmed payment reference and amount are required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_reference,0));
  IF EXISTS (SELECT 1 FROM public.external_payment_tracks WHERE reference_id = p_reference) OR EXISTS (
    SELECT 1 FROM public.transactions
    WHERE reference_id = p_reference AND contribution_id = p_group_id
      AND type = 'contribution' AND payment_method = 'bank_transfer' AND status = 'completed'
  ) THEN
    RETURN jsonb_build_object('alreadyProcessed',true);
  END IF;
  SELECT creator_id INTO v_creator FROM public.contribution_groups WHERE id=p_group_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Group account could not be resolved'; END IF;
  IF v_creator IS NOT NULL THEN
    PERFORM 1 FROM public.profiles WHERE id=v_creator FOR KEY SHARE;
  END IF;
  SELECT * INTO v_group FROM public.contribution_groups WHERE id=p_group_id FOR UPDATE;
  IF NOT FOUND OR v_group.creator_id IS DISTINCT FROM v_creator THEN
    RAISE EXCEPTION 'Group account changed during settlement';
  END IF;

  INSERT INTO public.transactions (user_id,contribution_id,type,amount,status,payment_method,reference_id,description,metadata)
  VALUES (v_group.creator_id,p_group_id,'contribution',p_amount,'completed','bank_transfer',p_reference,
    'Bank transfer to ' || v_group.name,coalesce(p_metadata,'{}'::jsonb) ||
    jsonb_build_object('senderName',p_sender_name,'senderBank',p_sender_bank,'paymentReference',p_reference,
      'requiresVerification',true,'votingRightsGranted',false,'outside_group_transfer',true))
  RETURNING id INTO v_tx;

  v_risk := CASE WHEN p_amount >= 2000000 THEN 'critical' WHEN p_amount >= 250000 THEN 'high' ELSE 'low' END;

  INSERT INTO public.external_payment_tracks
    (reference_id,source_channel,group_id,transaction_id,amount,sender_name,sender_bank,sender_account_masked,
      destination_account,verification_status,aml_risk_level,aml_flags)
  VALUES (p_reference,'group_bank_transfer',p_group_id,v_tx,p_amount,p_sender_name,p_sender_bank,p_metadata->>'senderAccount',
    p_metadata->>'accountNumber','unverified',v_risk,'["unlinked_external_sender"]'::jsonb);

  -- Outside bank transfers are NOT anonymous by default; anonymous is reserved for explicit in-app opt-in.
  INSERT INTO public.contributors
    (group_id,user_id,amount,total_contributed,contribution_count,has_voting_rights,join_method,anonymous,last_contribution_at,metadata)
  VALUES (p_group_id,NULL,p_amount,p_amount,1,false,'bank_transfer',false,now(),
    jsonb_build_object('senderName',p_sender_name,'senderBank',p_sender_bank,'paymentReference',p_reference));

  UPDATE public.contribution_groups SET current_amount = coalesce(current_amount,0) + p_amount, updated_at = now()
  WHERE id = p_group_id;

  IF v_group.creator_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id,type,title,message,related_id)
    VALUES (v_group.creator_id,'bank_transfer_received','Group bank transfer received',
      format('₦%s arrived in %s. Open the group to review the transfer.',
        to_char(p_amount,'FM999,999,999,990.00'),v_group.name),p_group_id);
  END IF;

  IF v_risk <> 'low' THEN
    INSERT INTO public.aml_alerts (alert_key,user_id,group_id,transaction_id,alert_type,severity,status,risk_score,amount,title,description)
    VALUES ('ext_webhook:' || p_reference,v_group.creator_id,p_group_id,v_tx,'external_payment_risk',v_risk,'open',
      CASE WHEN v_risk = 'critical' THEN 92 ELSE 78 END,p_amount,'Outside bank transfer',
      'An unassigned group bank transfer requires a compliance review.')
    ON CONFLICT (alert_key) DO NOTHING;
  END IF;

  RETURN jsonb_build_object('alreadyProcessed',false,'amount',p_amount,'groupId',p_group_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_group_contributors_safe(p_group_id uuid)
RETURNS TABLE (
  id uuid,
  group_id uuid,
  user_id uuid,
  amount numeric,
  total_contributed numeric,
  contribution_count integer,
  has_voting_rights boolean,
  join_method character varying,
  anonymous boolean,
  joined_at timestamp with time zone,
  last_contribution_at timestamp with time zone,
  metadata jsonb,
  created_at timestamp with time zone,
  contributor_name text,
  contributor_avatar text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_view_group(p_group_id) THEN RETURN; END IF;
  RETURN QUERY
  SELECT
    c.id,
    c.group_id,
    CASE WHEN NOT coalesce(c.anonymous,false) OR c.user_id=auth.uid() OR public.can_manage_group_roster(p_group_id) THEN c.user_id ELSE NULL END,
    c.amount,
    c.total_contributed::NUMERIC,
    c.contribution_count,
    c.has_voting_rights,
    c.join_method,
    c.anonymous,
    c.joined_at,
    c.last_contribution_at,
    CASE
      WHEN c.user_id = auth.uid() OR public.can_manage_group_roster(p_group_id) THEN c.metadata
      WHEN coalesce(c.anonymous, false) = false
        AND c.join_method = 'bank_transfer'
        AND NULLIF(btrim(c.metadata->>'senderName'), '') IS NOT NULL
        AND lower(btrim(c.metadata->>'senderName')) NOT IN (
          'collectipay', 'flutterwave', 'paystack',
          'anonymous', 'anonymous customer', 'unknown',
          'unknown customer', 'unknown sender', 'customer',
          'n/a', 'null', 'undefined'
        )
        THEN jsonb_build_object('senderName', btrim(c.metadata->>'senderName'))
      ELSE '{}'::jsonb
    END,
    c.created_at,
    CASE
      WHEN coalesce(c.anonymous, false) = true THEN 'Anonymous'
      WHEN c.join_method = 'bank_transfer'
        AND NULLIF(btrim(c.metadata->>'senderName'), '') IS NOT NULL
        AND lower(btrim(c.metadata->>'senderName')) NOT IN (
          'collectipay', 'flutterwave', 'paystack',
          'anonymous', 'anonymous customer', 'unknown',
          'unknown customer', 'unknown sender', 'customer',
          'n/a', 'null', 'undefined'
        )
        THEN btrim(c.metadata->>'senderName')
      ELSE COALESCE(NULLIF(btrim(p.name), ''), 'Contributor')
    END AS contributor_name,
    CASE
      WHEN coalesce(c.anonymous, false) = true THEN NULL
      ELSE p.preferences->>'profileImage'
    END AS contributor_avatar
  FROM public.contributors c
  LEFT JOIN public.profiles p ON c.user_id = p.id
  WHERE c.group_id = p_group_id
  ORDER BY c.total_contributed DESC, c.joined_at DESC;
END;
$function$;

-- Backfill existing unassigned outside bank transfers so their bank sender name is visible everywhere
UPDATE public.contributors
SET anonymous = false
WHERE join_method = 'bank_transfer'
  AND user_id IS NULL
  AND coalesce(anonymous, false) = true;

NOTIFY pgrst, 'reload schema';

COMMIT;
