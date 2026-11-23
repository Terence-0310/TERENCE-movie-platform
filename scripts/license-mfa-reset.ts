// Reset the license-admin TOTP factor of one account (lost phone).
// Deliberately a server-side CLI, not a web endpoint: whoever runs it already
// has shell + database access. Usage:
//   npm run license:mfa-reset -- --email owner@example.com --confirm

import { prisma } from '../src/be/shared/db/prisma'

async function main() {
  const i = process.argv.indexOf('--email')
  const email = i > 0 ? process.argv[i + 1] : undefined
  if (!email) throw new Error('--email is required')
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } })
  if (!user) throw new Error(`No user with e-mail ${email}`)
  if (!process.argv.includes('--confirm')) {
    console.log(`Would remove the MFA factor of ${email} (${user.role}). Re-run with --confirm.`)
    return
  }
  const { count } = await prisma.adminMfaFactor.deleteMany({ where: { userId: user.id } })
  console.log(count ? `MFA factor removed for ${email}; they must enrol again.` : `${email} had no MFA factor.`)
}

main()
  .catch((err) => {
    console.error(`mfa-reset: ${(err as Error).message}`)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
