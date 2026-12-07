import type { ReactionGroup } from "@/lib/reactions";

export type ReplyRef = {
  id: number;
  senderName: string;
  text: string;
  deleted: boolean;
};

export type ChatMessage = {
  id: number;
  senderId: string;
  senderName?: string | null;
  text: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  imageUrl: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
  reactions: ReactionGroup[];
  replyToId: number | null;
  replyTo: ReplyRef | null;
};

export function attachReplies(
  list: ChatMessage[],
  meId: string,
  nameOf: (senderId: string) => string
): ChatMessage[] {
  const byId = new Map(list.map((m) => [m.id, m]));
  return list.map((m) => {
    if (m.replyToId == null) return m;
    const t = byId.get(m.replyToId);
    if (!t) return m;
    return {
      ...m,
      replyTo: {
        id: t.id,
        senderName: t.senderId === meId ? "Ty" : nameOf(t.senderId),
        text: t.text,
        deleted: t.deleted,
      },
    };
  });
}
