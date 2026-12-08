import { supabase } from "@/integrations/supabase/client";
import {
  compressBannerImage,
  formatByteSize,
  readFileAsDataUrl,
  type CompressedBannerBlobResult,
} from "@/lib/imageCompression";

const BUCKET = "protected-group-covers";
export const PROTECTED_GROUP_COVER_PREFIX = `${BUCKET}:`;
export const GROUP_COVER_MAX_INPUT_BYTES = 25 * 1024 * 1024; // 25 MB

export interface GroupCoverUploadDetails {
  coverReference: string;
  originalBytes: number;
  compressedBytes: number;
  previewDataUrl?: string;
}

/**
 * Uploads an already-compressed group cover blob to the protected bucket without re-compressing it.
 */
export async function uploadPreparedGroupCover(
  userId: string,
  prepared: CompressedBannerBlobResult
): Promise<GroupCoverUploadDetails> {
  const path = `${userId}/${crypto.randomUUID()}.${prepared.ext}`;

  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(path, prepared.blob, {
      contentType: prepared.mimeType,
      cacheControl: "0",
      upsert: false,
    });

  if (uploadError) {
    throw new Error(uploadError.message || "Failed to upload cover photo.");
  }

  return {
    coverReference: PROTECTED_GROUP_COVER_PREFIX + path,
    originalBytes: prepared.originalBytes,
    compressedBytes: prepared.compressedBytes,
  };
}

/**
 * Compresses a group header / cover image using the same multi-step 2x progressive Retina HD
 * downsampling and visually-lossless WebP/JPEG encoder used for profile pictures before storing it.
 */
export async function uploadGroupCoverImageWithMeta(
  userId: string,
  file: File
): Promise<GroupCoverUploadDetails> {
  const prepared = await compressBannerImage(file, {
    maxInputBytes: GROUP_COVER_MAX_INPUT_BYTES,
    maxWidth: 1600,
    maxHeight: 1200,
    targetMaxBytes: 320 * 1024,
  });

  const [uploaded, previewDataUrl] = await Promise.all([
    uploadPreparedGroupCover(userId, prepared),
    readFileAsDataUrl(prepared.blob).catch(() => undefined),
  ]);

  return {
    ...uploaded,
    previewDataUrl,
  };
}

export async function uploadGroupCoverImage(userId: string, file: File): Promise<string> {
  const result = await uploadGroupCoverImageWithMeta(userId, file);
  return result.coverReference;
}

export function downloadGroupCover(reference: string) {
  return supabase.storage.from(BUCKET).download(reference.slice(PROTECTED_GROUP_COVER_PREFIX.length));
}

export { formatByteSize };

/**
 * Updates the cover reference on an existing group.
 */
export async function updateGroupCoverImage(groupId: string, coverReference: string | null) {
  const { error } = await supabase
    .from("contribution_groups")
    .update({
      cover_image_url: coverReference,
      updated_at: new Date().toISOString(),
    })
    .eq("id", groupId).select("id").single();

  if (error) throw error;
}
