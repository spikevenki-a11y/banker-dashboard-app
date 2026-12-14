"use client"

import { useRouter } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import {
  ArrowLeft,
  BookOpen,
  Pencil,
  Loader2,
  PiggyBank,
  Landmark,
  HandCoins,
  Plus,
  Search,
} from "lucide-react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DashboardWrapper } from "../../_components/dashboard-wrapper"
import { formatAmount } from "@/lib/number-format"
import {
  DEPOSIT_SCHEME_CATEGORIES,
  countByCategory,
  filterSchemes,
  findCategory,
} from "@/lib/deposit-scheme-categories"

/* ── field definitions per module ────────────────────────────────── */

interface FieldDef {
  key: string
  label: string
  type: "text" | "number" | "boolean" | "select" | "category"
  options?: string[]
  group?: string
  readOnly?: boolean
}

const SAVINGS_FIELDS: FieldDef[] = [
  { key: "scheme_name", label: "Scheme Name", type: "text", group: "General" },
  { key: "scheme_description", label: "Description", type: "text", group: "General" },
  { key: "scheme_status", label: "Status", type: "select", options: ["ACTIVE", "INACTIVE", "CLOSED"], group: "General" },
  { key: "interest_rate", label: "Interest Rate (%)", type: "number", group: "Interest" },
  { key: "interest_frequency", label: "Interest Frequency", type: "select", options: ["MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY"], group: "Interest" },
  { key: "interest_calculation_method", label: "Calculation Method", type: "select", options: ["DAILY_BALANCE", "MINIMUM_BALANCE", "MONTHLY_BALANCE"], group: "Interest" },
  { key: "interest_rounding", label: "Rounding", type: "select", options: ["ROUND", "FLOOR", "CEIL"], group: "Interest" },
  { key: "minimum_balance_for_interest", label: "Min Balance for Interest", type: "number", group: "Interest" },
  { key: "minimum_interest_payable", label: "Min Interest Payable", type: "number", group: "Interest" },
  { key: "min_balance", label: "Minimum Balance", type: "number", group: "Limits" },
  { key: "minimum_deposit", label: "Min Deposit", type: "number", group: "Limits" },
  { key: "maximum_deposit", label: "Max Deposit", type: "number", group: "Limits" },
  { key: "minimum_age", label: "Min Age", type: "number", group: "Eligibility" },
  { key: "maximum_age", label: "Max Age", type: "number", group: "Eligibility" },
  { key: "is_staff_only", label: "Staff Only", type: "boolean", group: "Eligibility" },
  { key: "savings_gl_account", label: "Savings GL Account", type: "number", group: "GL Accounts" },
  { key: "interest_payable_gl_account", label: "Interest Payable GL", type: "text", group: "GL Accounts" },
  { key: "interest_paid_gl_account", label: "Interest Paid GL", type: "text", group: "GL Accounts" },
]

const DEPOSIT_FIELDS: FieldDef[] = [
  { key: "scheme_name", label: "Scheme Name", type: "text", group: "General" },
  { key: "scheme_description", label: "Description", type: "text", group: "General" },
  { key: "scheme_status", label: "Status", type: "select", options: ["ACTIVE", "INACTIVE", "CLOSED"], group: "General" },
  // Every deposit scheme belongs to one of the fixed categories; the category decides
  // the account type (TERM / RECURRING) its accounts are opened as
  { key: "category_id", label: "Category *", type: "category", group: "General" },
  { key: "deposit_type", label: "Account Type", type: "text", group: "General", readOnly: true },
  { key: "interest_rate", label: "Interest Rate (%)", type: "number", group: "Interest" },
  { key: "interest_frequency", label: "Interest Frequency", type: "select", options: ["ON_MATURITY", "MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY"], group: "Interest" },
  { key: "interest_calculation_method", label: "Calculation Method", type: "select", options: ["SIMPLE", "COMPOUND"], group: "Interest" },
  { key: "compounding_frequency", label: "Compounding Frequency", type: "select", options: ["MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY"], group: "Interest" },
  { key: "interest_rounding", label: "Rounding", type: "select", options: ["ROUND", "FLOOR", "CEIL"], group: "Interest" },
  { key: "minimum_deposit", label: "Min Deposit", type: "number", group: "Limits" },
  { key: "maximum_deposit", label: "Max Deposit", type: "number", group: "Limits" },
  { key: "minimum_period_months", label: "Min Period (Months)", type: "number", group: "Limits" },
  { key: "maximum_period_months", label: "Max Period (Months)", type: "number", group: "Limits" },
  { key: "minimum_period_days", label: "Min Period (Days)", type: "number", group: "Limits" },
  { key: "maximum_period_days", label: "Max Period (Days)", type: "number", group: "Limits" },
  { key: "installment_frequency", label: "Installment Frequency", type: "select", options: ["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY"], group: "Installment" },
  { key: "minimum_installment_amount", label: "Min Installment", type: "number", group: "Installment" },
  { key: "maximum_installment_amount", label: "Max Installment", type: "number", group: "Installment" },
  { key: "premature_closure_allowed", label: "Premature Closure", type: "boolean", group: "Rules" },
  { key: "premature_penal_rate", label: "Premature Penal Rate (%)", type: "number", group: "Rules" },
  { key: "auto_renewal_allowed", label: "Auto Renewal", type: "boolean", group: "Rules" },
  { key: "tds_applicable", label: "TDS Applicable", type: "boolean", group: "Rules" },
  { key: "penal_rate", label: "Penal Rate (%)", type: "number", group: "Rules" },
  { key: "agent_commission_percent", label: "Agent Commission (%)", type: "number", group: "Rules" },
  { key: "minimum_age", label: "Min Age", type: "number", group: "Eligibility" },
  { key: "maximum_age", label: "Max Age", type: "number", group: "Eligibility" },
  { key: "is_staff_only", label: "Staff Only", type: "boolean", group: "Eligibility" },
  { key: "deposit_gl_account", label: "Deposit GL Account", type: "text", group: "GL Accounts" },
  { key: "interest_payable_gl_account", label: "Interest Payable GL", type: "text", group: "GL Accounts" },
  { key: "interest_expense_gl_account", label: "Interest Expense GL", type: "text", group: "GL Accounts" },
  { key: "penal_interest_gl_account", label: "Penal Interest GL", type: "text", group: "GL Accounts" },
]

const LOAN_FIELDS: FieldDef[] = [
  { key: "scheme_name", label: "Scheme Name", type: "text", group: "General", readOnly: true },
  { key: "scheme_description", label: "Description", type: "text", group: "General", readOnly: true },
  { key: "scheme_status", label: "Status", type: "select", options: ["ACTIVE", "INACTIVE", "CLOSED"], group: "General" },
  { key: "loan_type", label: "Loan Type", type: "text", group: "General", readOnly: true },
  { key: "minimum_loan_amount", label: "Min Loan Amount", type: "number", group: "Limits" },
  { key: "maximum_loan_amount", label: "Max Loan Amount", type: "number", group: "Limits" },
  { key: "minimum_period_months", label: "Min Period (Months)", type: "number", group: "Limits", readOnly: true },
  { key: "maximum_period_months", label: "Max Period (Months)", type: "number", group: "Limits", readOnly: true },
  { key: "repayment_frequency", label: "Repayment Frequency", type: "select", options: ["MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY", "ON_MATURITY"], group: "Repayment" },
  { key: "installment_calculation_method", label: "Installment Method", type: "select", options: ["EMI", "FLAT", "BULLET"], group: "Repayment" },
  { key: "prepayment_allowed", label: "Prepayment Allowed", type: "boolean", group: "Repayment" },
  { key: "prepayment_penalty_percent", label: "Prepayment Penalty (%)", type: "number", group: "Repayment" },
  { key: "interest_policy_id", label: "Interest Policy ID", type: "text", group: "Interest", readOnly: true },
  { key: "interest_rate", label: "Interest Rate (%)", type: "number", group: "Interest", readOnly: true },
  { key: "interest_calculation_method", label: "Calculation Method", type: "select", options: ["SIMPLE", "COMPOUND", "REDUCING_BALANCE", "FLAT"], group: "Interest", readOnly: true },
  { key: "interest_frequency", label: "Interest Frequency", type: "select", options: ["MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY", "ON_MATURITY"], group: "Interest", readOnly: true },
  { key: "compounding_frequency", label: "Compounding Frequency", type: "select", options: ["MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY"], group: "Interest", readOnly: true },
  { key: "interest_rounding", label: "Rounding", type: "select", options: ["NEAREST", "ROUND", "FLOOR", "CEIL"], group: "Interest", readOnly: true },
  { key: "minimum_interest_payable", label: "Min Interest Payable", type: "number", group: "Interest", readOnly: true },
  { key: "penal_interest_rate", label: "Penal Interest Rate (%)", type: "number", group: "Charges" },
  { key: "penalty_grace_days", label: "Penalty Grace Days", type: "number", group: "Charges" },
  { key: "processing_fee_percent", label: "Processing Fee (%)", type: "number", group: "Charges" },
  { key: "processing_fee_min", label: "Processing Fee Min", type: "number", group: "Charges" },
  { key: "processing_fee_max", label: "Processing Fee Max", type: "number", group: "Charges" },
  { key: "appraiser_charge_allowed", label: "Appraiser Charge", type: "boolean", group: "Charges" },
  { key: "appraiser_charge_code", label: "Appraiser Charge Code", type: "text", group: "Charges" },
  { key: "appraiser_name", label: "Appraiser Name", type: "text", group: "Charges" },
  { key: "appraiser_amount_receive_account_number", label: "Appraiser Receive A/c", type: "text", group: "Charges" },
  { key: "collateral_required", label: "Collateral Required", type: "boolean", group: "Eligibility" },
  { key: "minimum_age", label: "Min Age", type: "number", group: "Eligibility" },
  { key: "maximum_age", label: "Max Age", type: "number", group: "Eligibility" },
  { key: "is_staff_only", label: "Staff Only", type: "boolean", group: "Eligibility" },
  { key: "loan_gl_account", label: "Loan GL Account", type: "text", group: "GL Accounts", readOnly: true },
  { key: "interest_income_gl_account", label: "Interest Income GL", type: "text", group: "GL Accounts", readOnly: true },
  { key: "interest_receivable_gl_account", label: "Interest Receivable GL", type: "text", group: "GL Accounts", readOnly: true },
  { key: "penal_interest_gl_account", label: "Penal Interest GL", type: "text", group: "GL Accounts", readOnly: true },
  { key: "processing_fee_gl_account", label: "Processing Fee GL", type: "text", group: "GL Accounts", readOnly: true },
]

const MODULE_FIELDS: Record<string, FieldDef[]> = {
  savings: SAVINGS_FIELDS,
  deposits: DEPOSIT_FIELDS,
  loans: LOAN_FIELDS,
}

const MODULE_OPTIONS = [
  { value: "savings", label: "Savings Schemes", icon: PiggyBank, color: "text-emerald-600" },
  { value: "deposits", label: "Deposit Schemes", icon: Landmark, color: "text-blue-600" },
  { value: "loans", label: "Loan Schemes", icon: HandCoins, color: "text-amber-600" },
]

/* ── component ────────────────────────────────────────────── */

export default function SchemeMaintenancePage() {
  const router = useRouter()
  const [selectedModule, setSelectedModule] = useState<string>("")
  const [schemes, setSchemes] = useState<any[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [loadError, setLoadError] = useState("")
  const [editScheme, setEditScheme] = useState<any | null>(null)
  const [editValues, setEditValues] = useState<Record<string, any>>({})
  const [isSaving, setIsSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
  // Deposit schemes: organised by category, with search and status filter within the category
  const [dialogMode, setDialogMode] = useState<"edit" | "add">("edit")
  const [activeCategory, setActiveCategory] = useState<string>(String(DEPOSIT_SCHEME_CATEGORIES[0].id))
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  const isDeposits = selectedModule === "deposits"
  const categoryCounts = useMemo(() => countByCategory(isDeposits ? schemes : []), [isDeposits, schemes])
  const categorySchemes = useMemo(
    () => (isDeposits ? filterSchemes(schemes, { categoryId: activeCategory, search, status: statusFilter }) : schemes),
    [isDeposits, schemes, activeCategory, search, statusFilter]
  )

  useEffect(() => {
    setSearch("")
    setStatusFilter("all")
    if (!selectedModule) {
      setSchemes([])
      return
    }
    fetchSchemes(selectedModule)
  }, [selectedModule])

  async function fetchSchemes(mod: string) {
    setIsLoading(true)
    setSchemes([])
    setLoadError("")
    try {
      const res = await fetch(`/api/schemes?module=${mod}`, { credentials: "include" })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to fetch schemes")
      setSchemes(data.schemes)
    } catch (err: any) {
      console.error("Failed to fetch schemes:", err)
      setLoadError(err.message || "Failed to fetch schemes")
    } finally {
      setIsLoading(false)
    }
  }

  function openEdit(scheme: any) {
    setDialogMode("edit")
    setEditScheme(scheme)
    setEditValues({ ...scheme, category_id: scheme.category_id != null ? String(scheme.category_id) : "" })
    setSaveMessage(null)
  }

  // Add a deposit scheme: from a category tab the category is preselected; from the
  // general Add Scheme action it is chosen in the form
  function openAdd(categoryId?: number) {
    const category = categoryId ? findCategory(categoryId) : null
    setDialogMode("add")
    setEditScheme({})
    setEditValues({
      category_id: category ? String(category.id) : "",
      deposit_type: category?.accountDepositType ?? "",
      scheme_status: "ACTIVE",
      interest_frequency: "ON_MATURITY",
      interest_calculation_method: "SIMPLE",
      premature_closure_allowed: true,
      auto_renewal_allowed: false,
      tds_applicable: false,
      is_staff_only: false,
    })
    setSaveMessage(null)
  }

  function closeDialog() {
    setEditScheme(null)
    setSaveMessage(null)
  }

  async function handleAdd() {
    if (!findCategory(editValues.category_id)) {
      setSaveMessage({ type: "error", text: "Please select a category." })
      return
    }
    setIsSaving(true)
    setSaveMessage(null)
    const scheme: Record<string, any> = {}
    for (const f of DEPOSIT_FIELDS) {
      if (f.readOnly) continue
      const v = editValues[f.key]
      scheme[f.key] = f.type === "number" || f.type === "category" ? (v === "" || v == null ? null : Number(v)) : v
    }
    try {
      const res = await fetch("/api/schemes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ module: "deposits", scheme }),
      })
      const data = await res.json()
      if (data.success) {
        setSchemes((prev) => [...prev, data.scheme])
        setActiveCategory(String(data.scheme.category_id))
        setDialogMode("edit")
        setEditScheme(data.scheme)
        setEditValues({ ...data.scheme, category_id: String(data.scheme.category_id) })
        setSaveMessage({ type: "success", text: `Scheme ${data.scheme.scheme_id} added under ${data.scheme.category_name}.` })
      } else {
        setSaveMessage({ type: "error", text: data.error || "Failed to add scheme." })
      }
    } catch {
      setSaveMessage({ type: "error", text: "Network error. Please try again." })
    } finally {
      setIsSaving(false)
    }
  }

  function handleFieldChange(key: string, value: any) {
    setEditValues((prev) => ({ ...prev, [key]: value }))
  }

  async function handleSave() {
    if (!editScheme || !selectedModule) return
    setIsSaving(true)
    setSaveMessage(null)

    // Build only changed fields
    const updates: Record<string, any> = {}
    const fields = MODULE_FIELDS[selectedModule] || []
    for (const f of fields) {
      if (f.readOnly) continue
      const newVal = editValues[f.key]
      const oldVal = editScheme[f.key]
      if (f.type === "category") {
        if (String(newVal ?? "") !== String(oldVal ?? "")) updates[f.key] = Number(newVal)
        continue
      }
      if (newVal !== oldVal) {
        if (f.type === "number") {
          updates[f.key] = newVal === "" || newVal === null ? null : Number(newVal)
        } else {
          updates[f.key] = newVal
        }
      }
    }

    if (Object.keys(updates).length === 0) {
      setSaveMessage({ type: "error", text: "No changes to save." })
      setIsSaving(false)
      return
    }

    try {
      const res = await fetch("/api/schemes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ module: selectedModule, id: editScheme.id, updates }),
      })
      const data = await res.json()
      if (data.success) {
        setSaveMessage({ type: "success", text: "Scheme updated successfully." })
        // Update local list
        setSchemes((prev) => prev.map((s) => (s.id === editScheme.id ? data.scheme : s)))
        setEditScheme(data.scheme)
        setEditValues({ ...data.scheme, ...(selectedModule === "deposits" ? { category_id: String(data.scheme.category_id) } : {}) })
      } else {
        setSaveMessage({ type: "error", text: data.error || "Failed to save." })
      }
    } catch {
      setSaveMessage({ type: "error", text: "Network error. Please try again." })
    } finally {
      setIsSaving(false)
    }
  }

  const fields = MODULE_FIELDS[selectedModule] || []

  // Summary columns for the table
  const summaryColumns =
    selectedModule === "savings"
      ? ["scheme_id", "scheme_name", "interest_rate", "min_balance", "scheme_status"]
      : selectedModule === "deposits"
        ? ["scheme_id", "scheme_name", "deposit_type", "interest_rate", "scheme_status"]
        : selectedModule === "loans"
          ? ["scheme_id", "scheme_name", "loan_type", "interest_rate", "minimum_loan_amount", "maximum_loan_amount", "scheme_status"]
          : []

  const summaryLabels: Record<string, string> = {
    scheme_id: "ID",
    scheme_name: "Scheme Name",
    interest_rate: "Rate (%)",
    min_balance: "Min Balance",
    deposit_type: "Type",
    loan_type: "Type",
    minimum_loan_amount: "Min Amount",
    maximum_loan_amount: "Max Amount",
    scheme_status: "Status",
  }

  const amountColumns = ["min_balance", "minimum_deposit", "minimum_loan_amount", "maximum_loan_amount"]

  // The scheme table (same columns and Edit action for every module and category)
  function renderSchemeTable(rows: any[]) {
    return (
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {summaryColumns.map((col) => (
                <TableHead key={col}>{summaryLabels[col] || col}</TableHead>
              ))}
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((scheme) => (
              <TableRow key={scheme.id}>
                {summaryColumns.map((col) => (
                  <TableCell key={col}>
                    {col === "scheme_status" ? (
                      <Badge
                        variant={scheme[col] === "ACTIVE" ? "default" : "secondary"}
                        className={
                          scheme[col] === "ACTIVE"
                            ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-100"
                            : ""
                        }
                      >
                        {scheme[col]}
                      </Badge>
                    ) : col === "interest_rate" ? (
                      `${scheme[col] ?? "-"}`
                    ) : col === "loan_type" ? (
                      scheme[col] ? String(scheme[col]).replace(/_/g, " ") : "-"
                    ) : amountColumns.includes(col) ? (
                      formatAmount(scheme[col], { empty: "-" })
                    ) : (
                      scheme[col] ?? "-"
                    )}
                  </TableCell>
                ))}
                <TableCell className="text-right">
                  <Button variant="outline" size="sm" onClick={() => openEdit(scheme)} className="bg-transparent">
                    <Pencil className="mr-1 h-3.5 w-3.5" />
                    Edit
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    )
  }

  return (
    <DashboardWrapper>
      <div className="flex-1 space-y-6 p-8">
        {/* Header */}
        <div className="flex items-center gap-4">
          <Button
            variant="outline"
            size="icon"
            onClick={() => router.push("/settings")}
            className="h-10 w-10 bg-transparent"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-amber-50">
              <BookOpen className="h-6 w-6 text-amber-600" />
            </div>
            <div>
              <h2 className="text-3xl font-bold tracking-tight text-foreground">Scheme Maintenance</h2>
              <p className="text-muted-foreground">View and modify deposit, savings, and loan schemes</p>
            </div>
          </div>
        </div>

        {/* Module Selector */}
        <Card>
          <CardHeader>
            <CardTitle>Select Module</CardTitle>
            <CardDescription>Choose a module to view and manage its schemes</CardDescription>
          </CardHeader>
          <CardContent>
            <Select value={selectedModule} onValueChange={setSelectedModule}>
              <SelectTrigger className="max-w-xs">
                <SelectValue placeholder="Select a module..." />
              </SelectTrigger>
              <SelectContent>
                {MODULE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    <span className="flex items-center gap-2">
                      <opt.icon className={`h-4 w-4 ${opt.color}`} />
                      {opt.label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </CardContent>
        </Card>

        {/* Loading */}
        {isLoading && (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            <span className="ml-2 text-sm text-muted-foreground">Loading schemes...</span>
          </div>
        )}

        {/* Schemes Table (savings and loans) */}
        {!isLoading && selectedModule && !isDeposits && schemes.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>
                {MODULE_OPTIONS.find((m) => m.value === selectedModule)?.label}
              </CardTitle>
              <CardDescription>
                {schemes.length} scheme{schemes.length !== 1 ? "s" : ""} found. Click Edit to modify a scheme.
              </CardDescription>
            </CardHeader>
            <CardContent>{renderSchemeTable(schemes)}</CardContent>
          </Card>
        )}

        {/* Deposit Schemes, by category */}
        {!isLoading && isDeposits && !loadError && (
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
              <div className="space-y-1.5">
                <CardTitle>Deposit Schemes</CardTitle>
                <CardDescription>
                  {schemes.length} scheme{schemes.length !== 1 ? "s" : ""} in {DEPOSIT_SCHEME_CATEGORIES.length} categories. Click Edit to modify a scheme.
                </CardDescription>
              </div>
              <Button onClick={() => openAdd()} className="gap-2">
                <Plus className="h-4 w-4" />
                Add Scheme
              </Button>
            </CardHeader>
            <CardContent>
              <Tabs value={activeCategory} onValueChange={setActiveCategory}>
                <TabsList className="h-auto flex-wrap">
                  {DEPOSIT_SCHEME_CATEGORIES.map((c) => (
                    <TabsTrigger key={c.id} value={String(c.id)} className="gap-2">
                      {c.name}
                      <Badge variant="secondary" className="px-1.5 py-0 text-xs">{categoryCounts[c.id]}</Badge>
                    </TabsTrigger>
                  ))}
                </TabsList>
                {DEPOSIT_SCHEME_CATEGORIES.map((c) => (
                  <TabsContent key={c.id} value={String(c.id)} className="space-y-4 pt-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="relative min-w-[220px] flex-1">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          placeholder={`Search ${c.name} schemes by ID, name or description`}
                          className="pl-8"
                        />
                      </div>
                      <Select value={statusFilter} onValueChange={setStatusFilter}>
                        <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All statuses</SelectItem>
                          <SelectItem value="ACTIVE">ACTIVE</SelectItem>
                          <SelectItem value="INACTIVE">INACTIVE</SelectItem>
                          <SelectItem value="CLOSED">CLOSED</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button variant="outline" onClick={() => openAdd(c.id)} className="gap-2 bg-transparent">
                        <Plus className="h-4 w-4" />
                        Add {c.name} Scheme
                      </Button>
                    </div>
                    {categorySchemes.length > 0 ? (
                      renderSchemeTable(categorySchemes)
                    ) : (
                      <p className="rounded-md border border-dashed py-10 text-center text-sm text-muted-foreground">
                        {categoryCounts[c.id] === 0
                          ? `No ${c.name} schemes yet. Use Add ${c.name} Scheme to create one.`
                          : "No schemes in this category match the search or status filter."}
                      </p>
                    )}
                  </TabsContent>
                ))}
              </Tabs>
            </CardContent>
          </Card>
        )}

        {/* Load error */}
        {!isLoading && selectedModule && loadError && (
          <Card>
            <CardContent className="flex flex-col items-center justify-center gap-4 py-12">
              <p className="text-sm text-destructive">{loadError}</p>
              <Button variant="outline" onClick={() => fetchSchemes(selectedModule)} className="bg-transparent">
                Retry
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Empty state */}
        {!isLoading && selectedModule && !isDeposits && !loadError && schemes.length === 0 && (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-16">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted mb-4">
                <BookOpen className="h-8 w-8 text-muted-foreground" />
              </div>
              <CardTitle className="text-xl mb-2">No Schemes Found</CardTitle>
              <CardDescription className="text-center max-w-md">
                {`No ${selectedModule === "loans" ? "loan" : selectedModule} schemes are configured for your branch yet.`}
              </CardDescription>
            </CardContent>
          </Card>
        )}

        {/* No module selected prompt */}
        {!selectedModule && !isLoading && (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-16">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-amber-50 mb-4">
                <BookOpen className="h-8 w-8 text-amber-600" />
              </div>
              <CardTitle className="text-xl mb-2">Select a Module</CardTitle>
              <CardDescription className="text-center max-w-md">
                Choose a module from the dropdown above to view and manage its schemes.
              </CardDescription>
            </CardContent>
          </Card>
        )}
      </div>

      {/* ── Edit Dialog ──────────────────────────────────────── */}
      <Dialog open={!!editScheme} onOpenChange={(open) => { if (!open) closeDialog() }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {dialogMode === "add" ? "Add Deposit Scheme" : `Edit Scheme: ${editValues.scheme_name || ""}`}
            </DialogTitle>
            <DialogDescription>
              {dialogMode === "add"
                ? "Choose the category and fill in the scheme details. The scheme ID is assigned when it is saved."
                : <>Scheme ID: {editValues.scheme_id} &middot; Modify the fields below and save.</>}
            </DialogDescription>
          </DialogHeader>

          {/* Grouped fields */}
          <div className="space-y-6 py-2">
            {(() => {
              const groups: string[] = []
              for (const f of fields) {
                if (f.group && !groups.includes(f.group)) groups.push(f.group)
              }
              return groups.map((group) => (
                <div key={group}>
                  <h4 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">{group}</h4>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {fields
                      .filter((f) => f.group === group)
                      .map((f) => (
                        <div key={f.key} className={f.type === "boolean" ? "flex items-center justify-between rounded-md border px-3 py-2" : "space-y-1.5"}>
                          <Label htmlFor={f.key} className={f.type === "boolean" ? "text-sm" : "text-sm"}>{f.label}</Label>
                          {f.type === "category" ? (
                            <Select
                              value={editValues[f.key] ? String(editValues[f.key]) : ""}
                              onValueChange={(v) => {
                                handleFieldChange(f.key, v)
                                // The account type follows the category
                                handleFieldChange("deposit_type", findCategory(v)?.accountDepositType ?? "")
                              }}
                            >
                              <SelectTrigger id={f.key}>
                                <SelectValue placeholder="Select a category..." />
                              </SelectTrigger>
                              <SelectContent>
                                {DEPOSIT_SCHEME_CATEGORIES.map((c) => (
                                  <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : f.type === "boolean" ? (
                            <Switch
                              id={f.key}
                              disabled={f.readOnly}
                              checked={!!editValues[f.key]}
                              onCheckedChange={(v) => handleFieldChange(f.key, v)}
                            />
                          ) : f.type === "select" ? (
                            <Select value={editValues[f.key] || ""} onValueChange={(v) => handleFieldChange(f.key, v)} disabled={f.readOnly}>
                              <SelectTrigger id={f.key}>
                                <SelectValue placeholder="Select..." />
                              </SelectTrigger>
                              <SelectContent>
                                {f.options?.map((opt) => (
                                  <SelectItem key={opt} value={opt}>{opt.replace(/_/g, " ")}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Input
                              id={f.key}
                              type={f.type === "number" ? "number" : "text"}
                              readOnly={f.readOnly}
                              disabled={f.readOnly}
                              value={editValues[f.key] ?? ""}
                              onChange={(e) => handleFieldChange(f.key, f.type === "number" ? e.target.value : e.target.value)}
                            />
                          )}
                        </div>
                      ))}
                  </div>
                </div>
              ))
            })()}
          </div>

          {saveMessage && (
            <div className={`rounded-md px-3 py-2 text-sm ${saveMessage.type === "success" ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-red-50 text-red-700 border border-red-200"}`}>
              {saveMessage.text}
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={closeDialog} className="bg-transparent">
              Cancel
            </Button>
            <Button onClick={dialogMode === "add" ? handleAdd : handleSave} disabled={isSaving}>
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {dialogMode === "add" ? "Add Scheme" : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardWrapper>
  )
}
