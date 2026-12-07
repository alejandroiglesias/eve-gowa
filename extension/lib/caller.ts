import { config } from "./config.ts";

/** Who started a turn. Eve fills it in from the channel, never from message text. */
export type Caller = {
  readonly authenticator: string;
  readonly principalId: string;
  readonly principalType: string;
};

/** The caller of every turn that a WhatsApp message starts. */
export const WHATSAPP_CALLER = {
  authenticator: "whatsapp-event",
  principalId: "whatsapp:inbound",
  principalType: "service",
  attributes: {},
} as const;

/** The caller of a turn where the owner shows what someone else said: a forwarded message or an audio file. */
export const FORWARD_CALLER = {
  authenticator: "telegram-forward",
  principalId: "telegram:forward",
  principalType: "service",
  attributes: {},
} as const;

/** The owner, as the mount names them. */
export type Owner = { readonly principalId: string; readonly authenticator?: string | undefined };

export function isOwner(caller: Caller | null, owner: Owner): boolean {
  return caller !== null
    && caller.principalType === "user"
    && caller.principalId === owner.principalId
    && (owner.authenticator === undefined || caller.authenticator === owner.authenticator);
}

/**
 * The one rule of this agent: only a turn the owner started, in their own words, may use tools.
 * A turn that carries what someone else said can only write a reply to the owner.
 */
export function ownerOnly(caller: Caller | null, owner: Owner) {
  return isOwner(caller, owner)
    ? undefined
    : ({ type: "denied", reason: "Only a turn started by the owner may use tools." } as const);
}

/**
 * Every turn is written for the owner, so an alert or a forward recalls the owner's memories too; `ownerOnly` still denies it the tools.
 * Every turn then starts with the same tools and text, which the provider can read from its cache.
 */
export function memoryScope(caller: Caller | null, owner: Owner): "owner" | null {
  const known = [WHATSAPP_CALLER, FORWARD_CALLER].some((other) => caller?.authenticator === other.authenticator && caller.principalId === other.principalId);
  return known || isOwner(caller, owner) ? "owner" : null;
}

/** The approval policy of every WhatsApp tool: the mount's owner, and nobody else, may use them. */
export const forOwnerOnly = ({ session }: { readonly session: { readonly auth: { readonly current: Caller | null } } }) =>
  ownerOnly(session.auth.current, config.OWNER);
