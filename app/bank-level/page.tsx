"use client"

import { DashboardWrapper } from "../_components/dashboard-wrapper"
import { OtherBankAccountsPanel } from "./_components/other-bank-accounts-panel"

export default function BankLevelPage() {
  return (
    <DashboardWrapper>
      <OtherBankAccountsPanel />
    </DashboardWrapper>
  )
}
