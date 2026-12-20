import { API_CREDENTIALS, apiUrl } from "./api";

export interface FamilyMember {
  userId: string;
  name: string;
  email: string;
  avatar?: string | null;
  state?: string | null;
  role: "owner" | "member";
  joinedAt?: string;
}

export interface FamilyGroup {
  familyId: string;
  name: string;
  ownerId: string;
  inviteCode: string;
  alexaHandleId: string;
  myRole: "owner" | "member";
  members: FamilyMember[];
  createdAt?: string;
  updatedAt?: string;
}

export async function getMyFamily(): Promise<FamilyGroup | null> {
  const res = await fetch(apiUrl("/api/family"), { credentials: API_CREDENTIALS });
  if (!res.ok) return null;
  const data = await res.json().catch(() => ({}));
  return data?.family ?? null;
}

export async function createFamily(name: string, alexaHandleId?: string): Promise<FamilyGroup> {
  const res = await fetch(apiUrl("/api/family"), {
    method: "POST",
    credentials: API_CREDENTIALS,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, ...(alexaHandleId ? { alexaHandleId } : {}) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || data?.error || "Could not create family kitchen.");
  return data.family as FamilyGroup;
}

export async function joinFamily(inviteCode: string): Promise<FamilyGroup> {
  const res = await fetch(apiUrl("/api/family/join"), {
    method: "POST",
    credentials: API_CREDENTIALS,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ inviteCode }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || data?.error || "Could not join family kitchen.");
  return data.family as FamilyGroup;
}

export async function regenerateInviteCode(): Promise<FamilyGroup> {
  const res = await fetch(apiUrl("/api/family/invite/regenerate"), {
    method: "POST",
    credentials: API_CREDENTIALS,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || data?.error || "Could not regenerate invite code.");
  return data.family as FamilyGroup;
}

export async function updateFamily(patch: {
  name?: string;
  alexaHandleId?: string;
}): Promise<FamilyGroup> {
  const res = await fetch(apiUrl("/api/family"), {
    method: "PATCH",
    credentials: API_CREDENTIALS,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || data?.error || "Could not update family kitchen.");
  return data.family as FamilyGroup;
}

export async function removeFamilyMember(userId: string): Promise<{ dissolved: boolean; members?: FamilyMember[] }> {
  const res = await fetch(apiUrl(`/api/family/members/${encodeURIComponent(userId)}`), {
    method: "DELETE",
    credentials: API_CREDENTIALS,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || data?.error || "Could not remove member.");
  return data;
}
