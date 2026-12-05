# Pilot release notes (ADR 0033, the big update): draft

Status: **draft**, collected as pull requests merge. Nothing here is live on production. The tag name is chosen at the release sitting.

## For admins and integrations

- Adding a person: an organisation's administrators, invitations and CRM key add new accounts and existing members of that organisation; any other existing account is added by the platform owner. The CRM sign-in link serves learner accounts of the key's organisation only, and the CRM's employee sync adds and updates learner accounts only.
- Reset codes and sign-in links: a person who belongs to more than one organisation gets them from the platform's mailbox, on the sign-in page of any organisation that serves them. A learner or data analyst who belongs to one organisation gets them from that organisation's own mailbox; administrators get them from the platform's mailbox, as before.
