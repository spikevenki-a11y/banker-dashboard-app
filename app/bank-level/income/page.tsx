"use client"

import { useState } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DashboardWrapper } from "../../_components/dashboard-wrapper"
import AccountOpeningForm from "./_components/account-opening-form"
import AccountsList from "./_components/accounts-list"
import ViewAccount from "./_components/view-account"
import TransactionsList from "./_components/transactions-list"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useRouter } from "next/navigation"

export default function IncomePage() {
  const router = useRouter()
  const [activeTab, setActiveTab] = useState("list")
  const [selectedAccount, setSelectedAccount] = useState<string | null>(null)
  const [newAccountLedger, setNewAccountLedger] = useState("")
  const [transactionAccount, setTransactionAccount] = useState<string | null>(null)
  const [refreshTrigger, setRefreshTrigger] = useState(0)

  const handleAccountCreated = () => {
    setRefreshTrigger(prev => prev + 1)
    setActiveTab("list")
  }

  // Opening a tab by hand starts New Account and Transactions with nothing preselected
  const handleTabChange = (tab: string) => {
    setNewAccountLedger("")
    setTransactionAccount(null)
    setActiveTab(tab)
  }

  const handleAddAccount = (ledgerCode: string) => {
    setNewAccountLedger(ledgerCode)
    setActiveTab("open")
  }

  const handleViewAccount = (accountNumber: string) => {
    setSelectedAccount(accountNumber)
    setActiveTab("view")
  }

  const handleAddTransaction = (accountNumber: string) => {
    setTransactionAccount(accountNumber)
    setActiveTab("transactions")
  }

  return (
    <DashboardWrapper>
      <div className="p-8">
        <div className="mb-8">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => router.push("/fas")}
            className="mb-4"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to FAS
          </Button>
          <h1 className="text-3xl font-bold text-foreground">Income Module</h1>
          <p className="text-muted-foreground">Manage income accounts and transactions</p>
        </div>

        <Card>
          <CardContent>
            <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full">
              <TabsList className="grid w-full grid-cols-4">
                <TabsTrigger value="transactions">Transactions</TabsTrigger>
                <TabsTrigger value="view">View Account</TabsTrigger>
                <TabsTrigger value="list">List Accounts</TabsTrigger>
                <TabsTrigger value="open">New Account</TabsTrigger>
              </TabsList>

              <TabsContent value="list" className="mt-6">
                <AccountsList
                  onViewAccount={handleViewAccount}
                  onAddAccount={handleAddAccount}
                  refreshTrigger={refreshTrigger}
                />
              </TabsContent>

              <TabsContent value="open" className="mt-6">
                <AccountOpeningForm
                  onAccountCreated={handleAccountCreated}
                  onCancel={() => handleTabChange("list")}
                  initialLedgerCode={newAccountLedger}
                />
              </TabsContent>

              <TabsContent value="view" className="mt-6">
                <ViewAccount
                  accountNumber={selectedAccount}
                  onSelectAccount={setSelectedAccount}
                  onAddTransaction={handleAddTransaction}
                />
              </TabsContent>

              <TabsContent value="transactions" className="mt-6">
                <TransactionsList initialAccountNumber={transactionAccount} />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>
    </DashboardWrapper>
  )
}
