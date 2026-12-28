import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";

// Config without the Prisma adapter, so src/proxy.ts can check a session on
// every request without loading the database client. The full config in
// src/auth.ts extends this with the Prisma adapter for use in route
// handlers and server components.
export default {
  providers: [
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      authorization: { params: { prompt: "select_account" } },
    }),
  ],
  session: { strategy: "jwt" },
  callbacks: {
    async jwt({ token, user }) {
      if (user) token.uid = user.id;
      return token;
    },
    async session({ session, token }) {
      if (token.uid && session.user) {
        session.user.id = token.uid as string;
      }
      return session;
    },
  },
  pages: {
    signIn: "/signin",
  },
} satisfies NextAuthConfig;
