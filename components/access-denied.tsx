"use client"

import Link from "next/link"
import { ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { useAuth } from "@/lib/auth-context"
import { getHomePath } from "@/lib/auth/role-access"

/** Shown in place of a page the signed-in user's role is not permitted to open. */
export function AccessDenied() {
  const { user } = useAuth()
  const home = getHomePath(user?.role)

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Card className="w-full max-w-md">
        <CardContent className="flex flex-col items-center gap-4 p-8 text-center">
          <ShieldAlert className="h-12 w-12 text-destructive" aria-hidden />
          <div className="space-y-1">
            <h1 className="text-xl font-semibold">Access denied</h1>
            <p className="text-sm text-muted-foreground">
              Your role does not have permission to open this page. Contact your administrator if you
              need access.
            </p>
          </div>
          <Button asChild>
            <Link href={home}>Go to home</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
