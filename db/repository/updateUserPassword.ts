import argon2 from "argon2";

import { authenticateAccount, canResetPassword, canSignIn, claimAccount, ensureAccount, setAccountPassword } from "@/db/repository/accounts";
import { createI18nKey } from "@/lib/i18n/messages";

/**
 * Password reset (proved by a code sent to the mailbox): one password for every company, older sessions end. An
 * invited person without a login yet gets a first password (the code proves the mailbox, like the invitation link).
 */
const updateUserPassword = async (email: string, hashedPassword: string) => {
  try {
    if (canSignIn(await ensureAccount(email))) {
      await setAccountPassword({ email, passwordHash: hashedPassword, endSessions: true });
    } else if (!(await canResetPassword(email)) || !(await claimAccount({ email, passwordHash: hashedPassword }))) {
      return { message: createI18nKey("serverMessages.userNotFound"), success: false };
    }
    return { message: createI18nKey("serverMessages.passwordUpdatedSuccessfully"), success: true };
  } catch (error) {
    console.error("Error updating user password:", error);
    return { message: "Error updating user password: " + error, success: false };
  }
};

export const updateUserPasswordWithCurrent = async (email: string, currentPassword: string, newPassword: string) => {
  try {
    const auth = await authenticateAccount(email, currentPassword);
    if (!auth.success) {
      const wrongPassword = auth.message === createI18nKey("auth.invalidPassword");
      return { message: wrongPassword ? createI18nKey("serverMessages.currentPasswordIsIncorrect") : auth.message, success: false };
    }
    const passwordHash = await argon2.hash(newPassword + (process.env.PASSWORD_PEPPER || ""));
    await setAccountPassword({ email, passwordHash, endSessions: false });
    return { message: createI18nKey("serverMessages.passwordUpdatedSuccessfully"), success: true };
  } catch (error) {
    console.error("Error updating user password with current password:", error);
    return { message: "Error updating password: " + error, success: false };
  }
};

export default updateUserPassword;
