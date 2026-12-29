"use client"

import { useRouter } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ArrowLeft, ArrowLeftRight, ListOrdered, PenLine, RefreshCw } from "lucide-react"
import { DashboardWrapper } from "../../_components/dashboard-wrapper"

const portingCards = [
  {
    id: "update-openings",
    title: "Update Openings",
    description: "Enter opening balances carried over from the previous system",
    icon: PenLine,
    color: "text-blue-600",
    bgColor: "bg-blue-50",
    href: "/settings/porting-utilities/update-openings",
  },
  {
    id: "update-ledger-balances",
    title: "Update Ledger Balances",
    description: "Rebuild day-end balances from posted transactions",
    icon: RefreshCw,
    color: "text-emerald-600",
    bgColor: "bg-emerald-50",
    href: "/settings/porting-utilities/update-ledger-balances",
  },
  {
    id: "update-running-balance",
    title: "Update Running Balance",
    description: "Recalculate transaction running balances, module by module",
    icon: ListOrdered,
    color: "text-violet-600",
    bgColor: "bg-violet-50",
    href: "/settings/porting-utilities/update-running-balance",
  },
]

export default function PortingUtilitiesPage() {
  const router = useRouter()

  return (
    <DashboardWrapper>
      <div className="flex-1 space-y-6 p-8">
        <div className="flex items-center gap-4">
          <Button
            variant="outline"
            size="icon"
            onClick={() => router.push("/settings")}
            className="h-10 w-10 bg-transparent"
            aria-label="Back to Settings"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-orange-50">
              <ArrowLeftRight className="h-6 w-6 text-orange-600" />
            </div>
            <div>
              <h2 className="text-3xl font-bold tracking-tight text-foreground">Porting Utilities</h2>
              <p className="text-muted-foreground">Tools for porting data from the previous system</p>
            </div>
          </div>
        </div>

        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {portingCards.map((card) => (
            <Card
              key={card.id}
              className="cursor-pointer transition-all hover:shadow-lg hover:border-primary/50 group"
              onClick={() => router.push(card.href)}
            >
              <CardHeader className="pb-3">
                <div
                  className={`flex h-12 w-12 items-center justify-center rounded-lg ${card.bgColor} transition-transform group-hover:scale-110`}
                >
                  <card.icon className={`h-6 w-6 ${card.color}`} />
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <CardTitle className="text-lg">{card.title}</CardTitle>
                <CardDescription className="text-sm leading-relaxed">{card.description}</CardDescription>
                <Button variant="outline" className="w-full bg-transparent mt-2">
                  Open
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </DashboardWrapper>
  )
}
