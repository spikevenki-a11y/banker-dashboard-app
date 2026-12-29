"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { AlertCircle, Plus } from "lucide-react"
import { formatDate } from "@/lib/date-format"
import type { IncomeAccountRow } from "@/lib/income-ledger-groups"
import { formatMoney, toPaise } from "@/lib/money"

interface IncomeAccountDetails extends IncomeAccountRow {
  opening_date: string
  description: string | null
  gl_account: { accountname: string } | null
}

interface IncomeTransaction {
  id: string
  transaction_date: string
  voucher_type: string | null
  description: string
  debit_amount: string | number
  credit_amount: string | number
  running_balance: string | number
}

interface ViewAccountProps {
  accountNumber: string | null
  onSelectAccount: (accountNumber: string) => void
  onAddTransaction: (accountNumber: string) => void
}

const VOUCHER_TYPE_LABEL: Record<string, string> = { CASH: "Cash", TRANSFER: "Transfer" }

const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback)

function ErrorMessage({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-destructive/40 p-4" role="alert">
      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
      <div>
        <p className="font-medium text-destructive">{title}</p>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
    </div>
  )
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words">{children}</dd>
    </div>
  )
}

export default function ViewAccount({ accountNumber, onSelectAccount, onAddTransaction }: ViewAccountProps) {
  const router = useRouter()
  const [accounts, setAccounts] = useState<IncomeAccountRow[]>([])
  const [loadingAccounts, setLoadingAccounts] = useState(true)
  const [accountsError, setAccountsError] = useState<string | null>(null)

  const [account, setAccount] = useState<IncomeAccountDetails | null>(null)
  const [accountError, setAccountError] = useState<string | null>(null)
  const [transactions, setTransactions] = useState<IncomeTransaction[] | null>(null)
  const [transactionsError, setTransactionsError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    const fetchAccounts = async () => {
      try {
        const response = await fetch("/api/income/accounts")
        if (cancelled) return
        if (response.status === 401) return router.push("/login")
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || "Failed to fetch accounts")
        if (!cancelled) setAccounts(data.data)
      } catch (err) {
        if (!cancelled) setAccountsError(errorText(err, "Failed to fetch accounts"))
      } finally {
        if (!cancelled) setLoadingAccounts(false)
      }
    }

    fetchAccounts()
    return () => {
      cancelled = true
    }
  }, [router])

  useEffect(() => {
    // Clear the previous account first, so its figures never show under the new selection
    setAccount(null)
    setAccountError(null)
    setTransactions(null)
    setTransactionsError(null)
    if (!accountNumber) return

    let cancelled = false
    const id = encodeURIComponent(accountNumber)

    const fetchAccount = async () => {
      try {
        const response = await fetch(`/api/income/accounts/${id}`)
        if (cancelled) return
        if (response.status === 401) return router.push("/login")
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || "Failed to fetch account details")
        if (!cancelled) setAccount(data)
      } catch (err) {
        if (!cancelled) setAccountError(errorText(err, "Failed to fetch account details"))
      }
    }

    const fetchTransactions = async () => {
      try {
        const response = await fetch(`/api/income/transactions?account_number=${id}`)
        if (cancelled || response.status === 401) return
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || "Failed to fetch transactions")
        if (!cancelled) setTransactions(data)
      } catch (err) {
        if (!cancelled) setTransactionsError(errorText(err, "Failed to fetch transactions"))
      }
    }

    fetchAccount()
    fetchTransactions()
    return () => {
      cancelled = true
    }
  }, [accountNumber, router])

  // The account number is added only where the name alone would be ambiguous
  const options = accounts.map((a) => ({
    value: a.account_number,
    label:
      accounts.filter((other) => other.account_name === a.account_name).length > 1
        ? `${a.account_name} (${a.account_number})`
        : a.account_name,
  }))

  return (
    <Card>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="income-account">Income Account</Label>
          <SearchableSelect
            id="income-account"
            className="max-w-md"
            options={options}
            value={accountNumber ?? ""}
            onValueChange={onSelectAccount}
            placeholder={loadingAccounts ? "Loading accounts..." : "Select an income account"}
            searchPlaceholder="Search by account name"
            disabled={loadingAccounts || accounts.length === 0}
          />
        </div>

        {accountsError && <ErrorMessage title="Could not load income accounts" text={accountsError} />}

        {!accountNumber && !accountsError && !loadingAccounts && (
          <p className="py-8 text-center text-muted-foreground">
            {accounts.length === 0
              ? "No income accounts yet. Create one in the New Account tab."
              : "Select an income account to view its details."}
          </p>
        )}

        {accountNumber && accountError && <ErrorMessage title="Could not load this account" text={accountError} />}

        {accountNumber && !account && !accountError && (
          <div className="space-y-3" role="status" aria-label="Loading account details">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        )}

        {account && (
          <>
            <div className="flex flex-wrap items-center gap-x-10 gap-y-3 rounded-lg bg-primary/10 p-4">
              <div>
                <p className="text-xs text-muted-foreground">Account</p>
                <p className="text-lg font-semibold">
                  {account.account_name}
                  {account.account_status?.toUpperCase() !== "ACTIVE" && (
                    <span className="ml-2 text-sm font-normal text-muted-foreground">({account.account_status})</span>
                  )}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Total Income</p>
                <p className="text-lg font-semibold tabular-nums">{formatMoney(toPaise(account.current_balance))}</p>
              </div>
              <Button
                variant="outline"
                className="ml-auto"
                onClick={() => onAddTransaction(account.account_number)}
              >
                <Plus className="h-4 w-4" />
                Add Transaction
              </Button>
            </div>

            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Detail label="Ledger">
                {account.gl_account_code}
                {account.gl_account && ` - ${account.gl_account.accountname}`}
              </Detail>
              <Detail label="Opened On">{formatDate(account.opening_date)}</Detail>
              <Detail label="Transactions">{transactions ? transactions.length : "-"}</Detail>
              <Detail label="Description">{account.description || "-"}</Detail>
            </dl>

            <section className="space-y-2" aria-labelledby="income-transactions-heading">
              <h2 id="income-transactions-heading" className="font-semibold">
                Transactions
              </h2>
              {transactionsError ? (
                <ErrorMessage title="Could not load transactions" text={transactionsError} />
              ) : !transactions ? (
                <Skeleton className="h-40 w-full" />
              ) : transactions.length === 0 ? (
                <p className="border-t py-8 text-center text-muted-foreground">
                  No transactions recorded for this account yet.
                </p>
              ) : (
                <Table>
                  <TableHeader className="bg-muted">
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Voucher Type</TableHead>
                      <TableHead>Narration</TableHead>
                      <TableHead className="text-right">Credit</TableHead>
                      <TableHead className="text-right">Debit</TableHead>
                      <TableHead className="text-right">Balance</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {transactions.map((txn) => {
                      const credit = toPaise(txn.credit_amount)
                      const debit = toPaise(txn.debit_amount)
                      return (
                        <TableRow key={txn.id}>
                          <TableCell>{formatDate(txn.transaction_date)}</TableCell>
                          <TableCell>
                            {VOUCHER_TYPE_LABEL[txn.voucher_type ?? ""] ?? txn.voucher_type ?? "-"}
                          </TableCell>
                          <TableCell className="min-w-48 whitespace-normal">{txn.description}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {credit !== 0 && formatMoney(credit)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-destructive">
                            {debit !== 0 && formatMoney(debit)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatMoney(toPaise(txn.running_balance))}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              )}
            </section>
          </>
        )}
      </CardContent>
    </Card>
  )
}
