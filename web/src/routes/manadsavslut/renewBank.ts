import * as Bank from '../../lib/bank-feed-store'
import { redirectTo } from './redirect'

/** Restarts the bank login for `account` with the same bank, country and card
    person — one click to BankID. Returns false (nothing done) when the account
    carries no bank/country, so the caller can fall back to the bank picker.
    A failed start throws (BankFeedClientError) for the caller to toast. */
export async function renewBankLink(account: Bank.BankAccount): Promise<boolean> {
  if (!account.aspsp_name || !account.aspsp_country) return false
  const url = await Bank.startLink({ aspsp_name: account.aspsp_name, country: account.aspsp_country, fronted_by: account.fronted_by })
  redirectTo(url)
  return true
}
