import { z } from "zod";

/** One person's chat: a phone JID or a LID. */
export const DirectChat = z.string().regex(/^\d+@(s\.whatsapp\.net|lid)$/).brand<"DirectChat">();
export type DirectChat = z.infer<typeof DirectChat>;

export const GroupChat = z.string().regex(/^\d+(-\d+)?@g\.us$/).brand<"GroupChat">();
export type GroupChat = z.infer<typeof GroupChat>;

/** Status, broadcasts and channels are not chats. */
export const Chat = z.union([DirectChat, GroupChat]);
export type Chat = z.infer<typeof Chat>;

export const isGroup = (chat: Chat): chat is GroupChat => GroupChat.safeParse(chat).success;

/** Where a message may go: a chat, or a phone number with country code. */
export const Recipient = z.union([
  Chat,
  z.string().regex(/^\+?\d{8,15}$/).transform((phone) => `${phone.replace("+", "")}@s.whatsapp.net`).pipe(DirectChat),
]);
