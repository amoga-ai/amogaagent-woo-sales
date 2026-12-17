// Agent-owned cards for chat channels (Slack, Telegram). Core ships these empty; each agent fills them in.
// toolCard:        card for a tool's result. null → bots show the generic card, AI agents show no card.
// approvalDetails: details on an approval card, from the tool's input (e.g. "Confirm booking").
// toolActions:     buttons under a tool's card that send a message (e.g. "Book UA426" → "Book flight UA426").
import type { CardElement } from "chat";

export function toolCard(_toolName: string, _output: unknown): CardElement | null {
  return null;
}

export function approvalDetails(_toolName: string, _input: unknown): CardElement | null {
  return null;
}

export function toolActions(_toolName: string, _output: unknown): { label: string; text: string }[] {
  return [];
}