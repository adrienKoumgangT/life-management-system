import { useQuery } from "@tanstack/react-query";
import { get } from "./client";
import type { Account, AiProvider, Balance, Contact, Payee, TagRow } from "./types";

export const useAccounts = () => useQuery({ queryKey: ["accounts"], queryFn: () => get<Account[]>("/finance/accounts") });
export const useAiProviders = (enabled = true) => useQuery({ queryKey: ["ai", "providers"], queryFn: () => get<AiProvider[]>("/ai/providers"), enabled });
export const useBalances = () => useQuery({ queryKey: ["balances"], queryFn: () => get<Balance[]>("/finance/balances") });
export const usePayees = () => useQuery({ queryKey: ["payees"], queryFn: () => get<Payee[]>("/finance/payees") });
export const useTags = () => useQuery({ queryKey: ["tags"], queryFn: () => get<TagRow[]>("/finance/tags") });
export const useContacts = (includeArchived = false) =>
  useQuery({ queryKey: ["contacts", includeArchived], queryFn: () => get<Contact[]>(`/contacts${includeArchived ? "?include_archived=true" : ""}`) });
