import { redirect } from "next/navigation"

// Other Bank Accounts now lives directly on the Bank Level screen.
// Keep this route so old bookmarks and links still land in the right place.
export default function OtherBankAccountsRedirect() {
  redirect("/bank-level")
}
