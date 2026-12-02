import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Loader2, Mail, Trash2, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AuthGate } from "@/components/AuthGate";
import { SiteHeader } from "@/components/SiteHeader";
import { BlockedUsersCard } from "@/components/BlockedUsersCard";
import { deleteMyAccount } from "@/lib/account.functions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { getUserErrorMessage } from "@/lib/user-errors";

export const Route = createFileRoute("/profile")({
  head: () => ({
    meta: [
      { title: "Profile - Flashlark" },
      { name: "description", content: "Manage your Flashlark account." },
    ],
  }),
  component: ProfileRoute,
});

function ProfileRoute() {
  return (
    <AuthGate requireAuth>
      <ProfilePage />
    </AuthGate>
  );
}

// Usernames and avatars are hidden for now: Flashlark is a personal study tool, not a
// competition between learners. The profile page only manages the account itself.
function ProfilePage() {
  const navigate = useNavigate();
  const deleteAccountFn = useServerFn(deleteMyAccount);
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setEmail(data.session?.user.email ?? "");
      setLoading(false);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const handleDeleteAccount = async () => {
    setDeleting(true);

    try {
      await deleteAccountFn();
      setDeleteDialogOpen(false);
      await supabase.auth.signOut();
      toast.success("Account deleted.");
      await navigate({ to: "/auth", search: { mode: "login" }, replace: true });
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Could not delete your account."));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-6 py-10">
        <Link
          to="/dashboard"
          className="mb-8 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to dashboard
        </Link>

        <div className="mb-8">
          <p className="text-sm font-medium uppercase tracking-[0.14em] text-primary">Profile</p>
          <h1 className="mt-2 font-display text-4xl font-semibold tracking-tight">
            Manage your account
          </h1>
        </div>

        <section className="rounded-2xl border border-border bg-card p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <Mail className="h-5 w-5 text-accent" />
                Email
              </h2>
              <p className="mt-1 truncate text-sm text-muted-foreground">
                {loading ? "Loading..." : email || "Not available"}
              </p>
            </div>
            <Button type="button" variant="outline" onClick={() => navigate({ to: "/settings" })}>
              <UserRound className="h-4 w-4" />
              App settings
            </Button>
          </div>
        </section>

        <BlockedUsersCard />

        <section className="mt-6 rounded-2xl border border-destructive/30 bg-card p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-destructive">Delete account</h2>
              <p className="mt-1 max-w-xl text-sm text-muted-foreground">
                Permanently remove your account, decks, collections, and progress.
              </p>
            </div>
            <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
              <AlertDialogTrigger asChild>
                <Button type="button" variant="destructive" disabled={loading || deleting}>
                  <Trash2 className="h-4 w-4" />
                  Delete account
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete your account?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently deletes your Flashlark account and learning data. This action
                    cannot be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    disabled={deleting}
                    onClick={(event) => {
                      event.preventDefault();
                      void handleDeleteAccount();
                    }}
                  >
                    {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    Delete account
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </section>
      </main>
    </div>
  );
}
