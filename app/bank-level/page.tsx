"use client"

import { useRouter } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Building2 } from "lucide-react"
import { DashboardWrapper } from "../_components/dashboard-wrapper"

export default function BankLevelPage() {
  const router = useRouter()

  return (
    <DashboardWrapper>
    <div className="p-8">
      <div className="mb-6">
        <h1 className="text-3xl font-bold text-foreground">Bank Level</h1>
        <p className="text-muted-foreground">Non Member Accounting System</p>
      </div>

      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        <Card
          className="hover:shadow-lg transition-shadow cursor-pointer border-sky-200 hover:border-sky-400"
          onClick={() => router.push("/bank-level/other-bank-accounts")}
        >
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Other Bank Accounts</CardTitle>
            <Building2 className="h-4 w-4 text-sky-600" />
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground">Account managed in other institutions</p>
          </CardContent>
        </Card>
      </div>
    </div>
    </DashboardWrapper>
  )
}
