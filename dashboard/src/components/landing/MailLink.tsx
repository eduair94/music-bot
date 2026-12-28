import { CONTACT_EMAIL } from "@/lib/site";

/** Values for a message that names the contact address: `t.rich(key, mailLink)` with `<mail>{email}</mail>` in it. */
export const mailLink = {
  email: CONTACT_EMAIL,
  mail: (chunks: React.ReactNode) => (
    <a href={`mailto:${CONTACT_EMAIL}`} className="wrap-anywhere">
      {chunks}
    </a>
  ),
};
