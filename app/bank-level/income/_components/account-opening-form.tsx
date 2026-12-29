"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { Textarea } from "@/components/ui/textarea"
import { Loader2 } from "lucide-react"
import { useAuth } from "@/lib/auth-context"
import { formatDate } from "@/lib/date-format"
import { findAccountByName, type IncomeAccountRow, type IncomeLedger } from "@/lib/income-ledger-groups"
import { popup } from "@/lib/popup"

interface AccountOpeningFormProps {
  onAccountCreated: () => void
  onCancel: () => void
  initialLedgerCode?: string
}

type FieldErrors = { ledger?: string; name?: string }

const LEDGER_HELP = "Only income ledgers from the Chart of Accounts"

export default function AccountOpeningForm({
  onAccountCreated,
  onCancel,
  initialLedgerCode = "",
}: AccountOpeningFormProps) {
  const router = useRouter()
  const { user } = useAuth()

  const [ledgerCode, setLedgerCode] = useState(initialLedgerCode)
  const [accountName, setAccountName] = useState("")
  const [description, setDescription] = useState("")
  const [errors, setErrors] = useState<FieldErrors>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const [ledgers, setLedgers] = useState<IncomeLedger[]>([])
  const [loadingLedgers, setLoadingLedgers] = useState(true)
  const [ledgersError, setLedgersError] = useState<string | null>(null)
  const [accounts, setAccounts] = useState<IncomeAccountRow[]>([])

  useEffect(() => {
    let cancelled = false

    const fetchLedgers = async () => {
      try {
        const response = await fetch("/api/income/ledger-accounts")
        if (cancelled) return
        if (response.status === 401) return router.push("/login")
        const data = await response.json()
        if (!response.ok) throw new Error(data.error)
        if (!cancelled) setLedgers((data.accounts as IncomeLedger[]).filter((l) => !l.is_heading))
      } catch (err) {
        console.error("Error fetching income ledgers:", err)
        if (!cancelled) setLedgersError("Could not load the ledger accounts. Reopen this tab to try again.")
      } finally {
        if (!cancelled) setLoadingLedgers(false)
      }
    }

    // Used only for the same-name warning, so a failure here does not block the form
    const fetchAccounts = async () => {
      try {
        const response = await fetch("/api/income/accounts")
        if (!response.ok) return
        const data = await response.json()
        if (!cancelled) setAccounts(data.data)
      } catch (err) {
        console.error("Error fetching income accounts:", err)
      }
    }

    fetchLedgers()
    fetchAccounts()
    return () => {
      cancelled = true
    }
  }, [router])

  const sameName = findAccountByName(accounts, accountName)
  const ledgerError = errors.ledger ?? ledgersError

  const handleReset = () => {
    setLedgerCode(initialLedgerCode)
    setAccountName("")
    setDescription("")
    setErrors({})
    setSubmitError(null)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setSubmitError(null)

    const name = accountName.trim()
    const nextErrors: FieldErrors = {}
    if (!ledgerCode) nextErrors.ledger = "Select a ledger account"
    if (!name) nextErrors.name = "Enter the account name"
    setErrors(nextErrors)
    if (nextErrors.ledger || nextErrors.name) {
      document.getElementById(nextErrors.ledger ? "income-ledger" : "income-account-name")?.focus()
      return
    }

    setSaving(true)
    try {
      const response = await fetch("/api/income/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account_name: name,
          gl_account_code: Number(ledgerCode),
          description: description.trim(),
        }),
      })
      if (response.status === 401) return router.push("/login")
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Failed to create account")

      popup.success(`${data.data.account_name} created. Account number: ${data.data.account_number}`)
      onAccountCreated()
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to create account")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardContent>
        <form onSubmit={handleSubmit} noValidate className="space-y-5">
          <div className="grid items-start gap-4 md:grid-cols-[2fr_2.4fr_1fr]">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="income-ledger">
                Ledger Account (Income Head) <span className="text-destructive">*</span>
              </Label>
              <SearchableSelect
                id="income-ledger"
                options={ledgers.map((ledger) => ({
                  value: String(ledger.accountcode),
                  label: `${ledger.accountcode} - ${ledger.accountname}`,
                  group: ledger.groupname ?? undefined,
                }))}
                value={ledgerCode}
                onValueChange={(value) => {
                  setLedgerCode(value)
                  setErrors((prev) => ({ ...prev, ledger: undefined }))
                }}
                placeholder={loadingLedgers ? "Loading ledgers..." : "Select a ledger account"}
                searchPlaceholder="Search by code or name"
                footer={LEDGER_HELP}
                disabled={saving || loadingLedgers}
                aria-invalid={!!ledgerError}
                aria-describedby={ledgerError ? "income-ledger-error income-ledger-help" : "income-ledger-help"}
              />
              {ledgerError && (
                <p id="income-ledger-error" role="alert" className="text-xs text-destructive">
                  {ledgerError}
                </p>
              )}
              <p id="income-ledger-help" className="text-xs text-muted-foreground">
                {LEDGER_HELP}
              </p>
            </div>

            <div className="min-w-0 space-y-2">
              <Label htmlFor="income-account-name">
                Account Name <span className="text-destructive">*</span>
              </Label>
              <Input
                id="income-account-name"
                placeholder="Enter account name"
                maxLength={255}
                value={accountName}
                onChange={(e) => {
                  setAccountName(e.target.value)
                  setErrors((prev) => ({ ...prev, name: undefined }))
                }}
                disabled={saving}
                aria-required
                aria-invalid={!!errors.name}
                aria-describedby={errors.name || sameName ? "income-account-name-note" : undefined}
              />
              {errors.name ? (
                <p id="income-account-name-note" role="alert" className="text-xs text-destructive">
                  {errors.name}
                </p>
              ) : (
                sameName && (
                  <p id="income-account-name-note" role="status" className="text-xs font-medium text-destructive">
                    Warning: an account named &quot;{sameName.account_name}&quot; already exists (
                    {sameName.account_number}, ledger {sameName.gl_account_code}).
                  </p>
                )
              )}
            </div>

            <div className="min-w-0 space-y-2">
              <Label htmlFor="income-opening-date">Opening Date</Label>
              <Input
                id="income-opening-date"
                value={formatDate(user?.businessDate, "")}
                readOnly
                className="bg-muted text-muted-foreground"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="income-description">Description (Optional)</Label>
            <Textarea
              id="income-description"
              placeholder="Enter any additional details about this account..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={saving}
              rows={3}
            />
          </div>

          {submitError && (
            <p role="alert" className="text-sm text-destructive">
              {submitError}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={saving || loadingLedgers}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? "Creating Account..." : "Create Account"}
            </Button>
            <Button type="button" variant="outline" onClick={handleReset} disabled={saving}>
              Reset
            </Button>
            <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
