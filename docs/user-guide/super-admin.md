# Super Admin and operator guide

The operations console is where you onboard and manage clinics. It is separate from the clinic panel: you sign in at `/platform/login`, and you never see patient records.

There are two console roles:

- **Operator:** onboard clinics, manage plans, suspend and restore clinics.
- **Platform Admin:** everything an operator can do, plus managing operators and rescuing a locked-out clinic administrator.

## Signing in

Open `/platform/login` (**Operator sign-in**), enter your **Email** and **Password** and click **Sign in to console**, then the 6-digit code from your authenticator app if two-step sign-in is on. It is optional but strongly recommended for operators, who can suspend every clinic: turn it on under **Two-step sign-in** in the console menu (see [Two-step sign-in](README.md#two-step-sign-in)). The first time, you also confirm your email with a 6-digit code sent to it. Console sessions last one hour from sign-in. Change your password under **My password** (at least 12 characters).

## The estate

**Estate** is your home page. It shows how many **Clinics** exist, how many are **Suspended**, **Active clinic staff** and **Active operators**, and **Recent console activity**. A warning appears when some clinics have no plan.

## Onboarding a clinic

1. Click **Onboard a clinic**.
2. Under **Clinic**, enter the **Clinic name** and a **Clinic code**. Staff type the code when they sign in, so keep it short and memorable (for example `sunrise-clinic`). Choose the **Plan** and **Timezone**, and add the contact details.
3. Under **First administrator**, enter their **First name**, **Last name** and **Email**.
4. Click **Create clinic**.
5. **Clinic created** shows the clinic code, the administrator's email and a one-time password marked **Shown once**. Copy it and send it to the administrator securely (not in the same message as the email address if you can avoid it). Click **I have saved it**.

The administrator must change the password at first sign-in. If the button reads **Onboarding switched off**, the server is not configured for onboarding; ask whoever runs the server.

## Plans and modules

A plan decides which optional modules a clinic gets, in two sections:

- **CMS**: Pharmacy, Lab, Inpatient, WhatsApp messaging, Reports, Analytics (needs Reports) and 3D organ models. Patients, appointments, the queue, consultations, prescriptions, billing and the audit trail are always included.
- **HMS**: one tick box each for Inpatient (hospital), Emergency, Bed board, Admission requests, Nursing, Transfers, Insurance desk, Ward stock, Housekeeping and Approvals. Bed board, Admission requests, Nursing, Transfers and Insurance desk need the hospital Inpatient, which is ticked with them.

If both Inpatient boxes are ticked, the clinic gets the HMS one. When a module is left out, its step is skipped: without Housekeeping a freed bed is vacant at once, without Approvals a discount or refund is applied at once by staff allowed to change bills, and without the Insurance desk or Ward stock a discharge does not wait for them.

- **Plans → New plan:** enter a name and description, tick the modules, click **Create plan**.
- **Edit** a plan to change its modules. Changes apply to every clinic on that plan straight away. Untick **Available for new assignments** to retire a plan; clinics already on it keep it.
- To change a clinic's plan, open the clinic, choose a **Plan** under **Plan & modules** and click **Save plan**.

### Staff accounts per role

A plan also says how many **active** staff accounts a clinic can have for each role: Clinic Admin, Receptionist, Nurse, Doctor, Pharmacist, Lab Technician, Analyst and Auditor. For example, a Basic plan might allow 1 Doctor, 1 Nurse and 1 Receptionist.

- In **New plan** or **Edit**, fill in **Staff accounts per role**. Leave a role blank for no limit; enter **0** for a role the plan does not include. Every clinic needs at least 1 Clinic Admin. The plan card shows the limits.
- Disabled accounts do not count, so a clinic frees a place by disabling someone who has left. A person with two roles (say Doctor and Clinic Admin) takes a place in each.
- The clinic sees its limits on its **Staff** page. A role that is full cannot be ticked for a new person, and the clinic is told to contact NuvaLyf.

**When a clinic buys more** (Platform Admin): open the clinic and find **Staff accounts by role**. It shows each role's accounts **In use**, the **Plan**'s limit, and **This clinic**'s setting. For each role choose:

- **As plan:** the plan's limit applies (the default).
- **Set number:** this clinic's own limit, for example 3 doctors after it pays for 2 more. It replaces the plan's limit for that role and stays if the plan's limits change later.
- **No limit:** as many as the clinic needs.

Add the invoice or reason under **Reason or invoice reference** and click **Save account limits**. The change, old and new limits and your reference are recorded in the console audit (`CLINIC_SEATS_CHANGED`). It applies at once.

Lowering a limit below what is in use disables nobody: the clinic is shown as **Over the limit** and cannot add more of that role until it is back under. Operators can see the limits; only Platform Admins can change them.

## Suspending and restoring a clinic

Open the clinic from **Clinics** and click **Suspend clinic**. Enter a **Reason** and confirm. Everyone at that clinic is signed out immediately and cannot sign in until you **Restore clinic**. No data is deleted.

## Rescuing a clinic administrator (Platform Admin)

If a clinic's only administrator is locked out, open the clinic. Under **Clinic administrators**, click **Rescue** next to their email, then **Issue new password**. Give them the one-time password securely. Rescue also clears their two-step sign-in, since a locked-out administrator has usually lost the phone too; they set it up again. The rescue is recorded in the console's audit log.

## Operators (Platform Admin)

- **Add operator:** enter the name, email and role, then **Create operator**. Pass on the one-time password.
- **Edit:** change their role, or set the status to **Disabled** to remove access.
- **New password:** issues a fresh one-time password.
- **Reset two-step:** for an operator who has lost their phone. Their sessions end and they set it up again.

You cannot disable yourself or remove the last active Platform Admin. If the only Platform Admin loses both the phone and the recovery codes, someone with server access runs `npm run db:reset-operator-mfa -- <email>` (recorded in the console's audit log).
