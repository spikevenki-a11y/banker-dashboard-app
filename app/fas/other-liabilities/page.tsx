"use client"

import { useRouter } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { AlertCircle, ArrowLeft, Gift, Shield, TrendingDown } from "lucide-react"
import { DashboardWrapper } from "@/app/_components/dashboard-wrapper"

/** FAS → Other Liabilities: the liability groups, each opening its existing module. */
export default function FASOtherLiabilitiesPage() {
  const router = useRouter()

  return (
    <DashboardWrapper>
      <div className="p-8">
        <div className="mb-6 flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => router.push("/fas")} aria-label="Back to FAS">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-3xl font-bold text-foreground">Other Liabilities</h1>
            <p className="text-muted-foreground">FAS · Liability groups</p>
          </div>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <Card
            className="hover:shadow-lg transition-shadow cursor-pointer border-violet-200 hover:border-violet-400"
            onClick={() => router.push("/bank-level/reserve-and-fund")}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Reserve & Funds</CardTitle>
              <Shield className="h-4 w-4 text-violet-600" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">Reserve and Funds Management</p>
            </CardContent>
          </Card>

          <Card
            className="hover:shadow-lg transition-shadow cursor-pointer border-amber-200 hover:border-amber-400"
            onClick={() => router.push("/bank-level/provisions")}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Provisions</CardTitle>
              <AlertCircle className="h-4 w-4 text-amber-600" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">Provisions Management</p>
            </CardContent>
          </Card>

          <Card
            className="hover:shadow-lg transition-shadow cursor-pointer border-emerald-200 hover:border-emerald-400"
            onClick={() => router.push("/bank-level/grants-and-subsidies")}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Grants & Subsidies</CardTitle>
              <Gift className="h-4 w-4 text-emerald-600" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">Grants and Subsidies Management</p>
            </CardContent>
          </Card>

          <Card
            className="hover:shadow-lg transition-shadow cursor-pointer border-teal-200 hover:border-teal-400"
            onClick={() => router.push("/bank-level/other-liabilities")}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium">Other Liabilities</CardTitle>
              <TrendingDown className="h-4 w-4 text-teal-600" />
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground">Other Liabilities</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </DashboardWrapper>
  )
}
