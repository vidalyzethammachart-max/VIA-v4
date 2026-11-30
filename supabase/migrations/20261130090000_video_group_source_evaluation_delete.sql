-- Allow deleting an evaluation that is a source of a video group evaluation.
-- The RESTRICT foreign key blocked every delete (owner, case leader, admin) for any evaluation
-- that had been combined into a group.
--
-- The source rows are kept on purpose: can_view_video_group and document-artifact-url decide who
-- may see a group from video_group_evaluation_sources.video_case_id. Cascading the rows away would
-- hide the group from that case's members. The group keeps its own scores in source_snapshot and
-- combined_scores, so evaluation_id stays only as a historical reference that may point to a
-- deleted evaluation.
--
-- video_case_aggregate_sources keeps its RESTRICT foreign key: sync_video_case_aggregate_sources
-- rejects aggregates whose source_evaluation_ids name a missing evaluation.

ALTER TABLE public.video_group_evaluation_sources
  DROP CONSTRAINT IF EXISTS video_group_evaluation_sources_evaluation_id_fkey;

CREATE INDEX IF NOT EXISTS idx_video_group_evaluation_sources_evaluation
  ON public.video_group_evaluation_sources (evaluation_id);

NOTIFY pgrst, 'reload schema';
