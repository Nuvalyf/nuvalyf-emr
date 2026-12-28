// One clinic day, end to end: onboarding -> admin set-up -> front desk ->
// nurse triage -> doctor consultation -> lab.
import { execSync } from "child_process";
import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { clinicFirstSignIn, operatorSignIn, readOneTimePassword } from "./helpers";

test.describe.configure({ mode: "serial" });

const suffix = Date.now().toString(36).slice(-6);
const clinicCode = `e2e-${suffix}`;
const accounts = {
  admin: { email: `admin@${clinicCode}.test`, password: "Lotus-Garden-2026", otp: "" },
  doctor: { email: `doctor@${clinicCode}.test`, password: "River-Stone-2026", otp: "" },
  desk: { email: `desk@${clinicCode}.test`, password: "Maple-Window-2026", otp: "" },
  nurse: { email: `nurse@${clinicCode}.test`, password: "Coral-Bridge-2026", otp: "" },
  lab: { email: `lab@${clinicCode}.test`, password: "Amber-Field-2026", otp: "" },
  pharm: { email: `pharm@${clinicCode}.test`, password: "Cedar-Lamp-2026", otp: "" },
  auditor: { email: `auditor@${clinicCode}.test`, password: "Quartz-Harbor-2026", otp: "" },
  analyst: { email: `analyst@${clinicCode}.test`, password: "Willow-Prism-2026", otp: "" },
};
const patientName = `Anika Verma${suffix}`;

let adminPage: Page;
let deskPage: Page;
let nursePage: Page;
let doctorPage: Page;
let labPage: Page;
let pharmPage: Page;
let auditorPage: Page;
let analystPage: Page;
let encounterUrl = "";

test.beforeAll(async ({ browser }) => {
  adminPage = await (await browser.newContext()).newPage();
  deskPage = await (await browser.newContext()).newPage();
  nursePage = await (await browser.newContext()).newPage();
  doctorPage = await (await browser.newContext()).newPage();
  labPage = await (await browser.newContext()).newPage();
  pharmPage = await (await browser.newContext()).newPage();
  auditorPage = await (await browser.newContext()).newPage();
  analystPage = await (await browser.newContext()).newPage();
});

test("Super Admin onboards a clinic", async ({ page }) => {
  await operatorSignIn(page);

  // A plan with every module, so the clinic gets the lab.
  await page.goto("/platform/plans");
  await page.getByRole("button", { name: "New plan" }).click();
  await page.getByLabel("Name").fill(`E2E Full ${suffix}`);
  for (const key of ["pharmacy", "lab", "inpatient", "whatsapp", "reports", "analytics"]) {
    await page.locator(`input[name="modules[]"][value="${key}"]`).check();
  }
  await page.getByRole("button", { name: "Create plan" }).click();
  await expect(page.getByText("Plan created")).toBeVisible();

  await page.goto("/platform/tenants?onboard=1");
  await page.getByLabel("Clinic name").fill(`E2E Clinic ${suffix}`);
  await page.getByLabel("Clinic code").fill(clinicCode);
  await page.locator('select[name="planId"]').selectOption({ label: `E2E Full ${suffix}` });
  await page.getByLabel("First name").fill("Ira");
  await page.getByLabel("Last name").fill("Admin");
  await page.locator('input[name="adminEmail"]').fill(accounts.admin.email);
  await page.getByRole("button", { name: "Create clinic" }).click();
  accounts.admin.otp = await readOneTimePassword(page);
  await page.waitForURL(/\/platform\/tenants\/[0-9a-f-]+$/);
  await expect(page.getByText(accounts.admin.email)).toBeVisible();
});

test("Clinic Admin sets up services, staff and a schedule", async () => {
  const page = adminPage;
  await clinicFirstSignIn(page, clinicCode, accounts.admin.email, accounts.admin.otp, accounts.admin.password);

  await page.goto("/settings/services");
  await page.getByRole("button", { name: "New service" }).click();
  await page.getByLabel("Name").fill("General consultation");
  await page.getByLabel("Duration (minutes)").fill("15");
  await page.getByLabel(/Price/).fill("500");
  await page.getByRole("button", { name: "Create service" }).click();
  await expect(page.getByRole("cell", { name: "General consultation" })).toBeVisible();

  await page.goto("/settings/users");
  for (const [key, role, first] of [
    ["doctor", "doctor", "Dev"],
    ["desk", "receptionist", "Diya"],
    ["nurse", "nurse", "Neha"],
    ["lab", "lab_tech", "Lalit"],
    ["pharm", "pharmacist", "Pia"],
    ["auditor", "auditor", "Avi"],
    ["analyst", "analyst", "Ana"],
  ] as const) {
    await page.getByRole("button", { name: "Add staff" }).click();
    await page.getByLabel("First name").fill(first);
    await page.getByLabel("Last name").fill("Test");
    await page.getByLabel("Email (sign-in)").fill(accounts[key].email);
    await page.locator(`input[value="${role}"]`).check();
    if (role === "doctor") await page.getByLabel("Medical registration number").fill("KMC-2026-0042");
    await page.getByRole("button", { name: "Create account" }).click();
    accounts[key].otp = await readOneTimePassword(page);
  }

  await page.goto("/settings/schedules");
  await page.getByRole("link", { name: "Edit" }).first().click();
  // Every day, all day, so the test can book whatever day and hour it runs.
  for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]) {
    const row = page.locator("div.rounded-2xl", { has: page.getByText(day, { exact: true }) }).first();
    await row.getByRole("button", { name: "Add hours" }).click();
    await row.getByLabel(`${day} start`).fill("00:00");
    await row.getByLabel(`${day} end`).fill("23:59");
  }
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByText("Schedule saved")).toBeVisible();
});

test("Receptionist cannot reach administration", async () => {
  const page = deskPage;
  await clinicFirstSignIn(page, clinicCode, accounts.desk.email, accounts.desk.otp, accounts.desk.password);
  await expect(page.getByRole("navigation", { name: "Main" }).getByText("Staff")).toHaveCount(0);
  const response = await page.goto("/settings/users");
  expect(response?.status()).toBe(403);
});

test("Registration requires a duplicate search, and a reason to override a likely duplicate", async () => {
  const page = deskPage;
  await page.goto("/patients/new");
  const registerButton = page.getByRole("button", { name: "Register patient" });
  await expect(registerButton).toBeDisabled();

  await page.getByLabel("First name").fill("Anika");
  await page.getByLabel("Last name").fill(`Verma${suffix}`);
  await page.getByLabel("Mobile").fill("+91 98450 77777");
  await page.getByLabel("or age (years)").fill("29");
  await page.getByRole("button", { name: "Search for existing patients" }).click();
  await expect(page.getByText("No matches. Safe to register.")).toBeVisible();

  // Editing details after the search locks registration again.
  await page.getByLabel("or age (years)").fill("30");
  await expect(registerButton).toBeDisabled();
  await page.getByRole("button", { name: "Search for existing patients" }).click();
  await page.locator('select[name="sex"]').selectOption("female");
  await registerButton.click();
  await page.waitForURL(/\/patients\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: patientName })).toBeVisible();

  // Same person again: flagged, needs a reason.
  await page.goto("/patients/new");
  await page.getByLabel("First name").fill("Anika");
  await page.getByLabel("Last name").fill(`Verma${suffix}`);
  await page.getByLabel("Mobile").fill("09845077777");
  await page.getByLabel("or age (years)").fill("30");
  await page.getByRole("button", { name: "Search for existing patients" }).click();
  await expect(page.getByText("Likely the same person")).toBeVisible();
  await page.locator('select[name="sex"]').selectOption("female");
  await page.getByRole("button", { name: "Register patient" }).click();
  await expect(page.getByText("Explain in a sentence")).toBeVisible();
});

test("Book an appointment and check the patient in", async () => {
  const page = deskPage;
  await page.goto("/patients");
  await page.getByRole("searchbox", { name: "Search patients" }).fill(`Verma${suffix}`);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("link", { name: patientName }).click();
  await page.getByRole("link", { name: "Book appointment" }).click();

  // The clinic was onboarded with the default timezone.
  await expect(page.getByText("clinic time (Asia/Kolkata)")).toBeVisible();
  const firstSlot = page.locator("button[aria-pressed]").first();
  await expect(firstSlot).toBeVisible();
  const time = (await firstSlot.innerText()).trim();
  await firstSlot.click();
  await page.getByRole("button", { name: `Book ${time}` }).click();
  await page.waitForURL(/\/appointments\?date=/);
  await expect(page.getByText(patientName)).toBeVisible();

  await page.getByRole("button", { name: "Check in" }).first().click();
  await expect(page.getByText("wait clock started")).toBeVisible();
  await page.goto("/queue");
  await expect(page.getByRole("link", { name: patientName })).toBeVisible();
});

test("An emergency goes to the front of the queue and leaves an urgent task", async () => {
  const page = deskPage;
  await page.goto("/queue");
  await page.getByRole("button", { name: "Emergency" }).click();
  await page.getByLabel("Description").fill(`Unknown male ${suffix}, approx 40`);
  await page.getByLabel("Phone of person who brought them").fill("9811100000");
  await page.getByRole("button", { name: "Admit to front of queue" }).click();
  await expect(page.getByText(/Emergency admitted as P-/)).toBeVisible();

  await page.reload();
  const first = page.locator("ol > li").first();
  await expect(first).toContainText(`Unknown male ${suffix}`);
  await expect(first).toContainText("Brought in by 9811100000");

  await page.goto("/today");
  await expect(page.getByText(`Complete the record for emergency patient "Unknown male ${suffix}, approx 40"`)).toBeVisible();
});

test("Nurse triages: flagged vitals, an allergy, then hands over", async () => {
  const page = nursePage;
  await clinicFirstSignIn(page, clinicCode, accounts.nurse.email, accounts.nurse.otp, accounts.nurse.password);
  await expect(page.getByRole("heading", { name: "Triage" })).toBeVisible();
  await page.getByRole("button", { name: `Start triage for ${patientName}` }).click();
  await page.waitForURL(/\/encounters\/[0-9a-f-]+$/);
  encounterUrl = page.url();
  await expect(page.getByLabel("Allergies")).toContainText("Allergies not recorded yet");

  await page.getByRole("button", { name: "Record vitals" }).click();
  await page.getByLabel("Temperature (°C)").fill("38.6");
  await page.getByLabel("Pulse (/min)").fill("88");
  await page.getByLabel("Systolic BP (mmHg)").fill("150");
  await page.getByLabel("Diastolic BP (mmHg)").fill("92");
  await page.getByRole("button", { name: "Save vitals" }).click();
  await expect(page.getByText(/Vitals recorded\. Flagged: Temperature high/)).toBeVisible();
  await expect(page.getByText(/Updated Just now/)).toBeVisible();

  // Notes for the doctor, and contact details; no access to anything the doctor writes.
  await page.getByLabel("Chief complaint").fill("Fever and sore throat");
  await page.getByLabel("Nursing notes").fill("Came in shivering");
  await page.getByRole("button", { name: "Save triage notes" }).click();
  await expect(page.getByText("Triage notes saved")).toBeVisible();
  await page.getByRole("button", { name: "Update contact" }).click();
  await page.getByRole("dialog").getByLabel("City").fill("Chennai");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Contact details saved")).toBeVisible();
  await expect(page.getByLabel("History")).toHaveCount(0);
  await expect(page.getByRole("searchbox", { name: "Search medicines" })).toHaveCount(0);

  await page.getByRole("button", { name: "Add allergy" }).click();
  await page.getByLabel("Substance").fill("Penicillin");
  await page.getByLabel("Medicine class").selectOption({ label: "Penicillins" });
  await page.getByLabel("Severity").selectOption("severe");
  await page.getByRole("button", { name: "Record allergy" }).click();
  await expect(page.getByLabel("Allergies").first()).toContainText("Penicillin");

  await page.getByRole("button", { name: "Ready for doctor" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Hand over" }).click();
  await expect(page.getByText("Patient is ready for the doctor")).toBeVisible();
});

test("Doctor is warned about the allergy, prescribes, orders a test and signs", async () => {
  const page = doctorPage;
  await clinicFirstSignIn(page, clinicCode, accounts.doctor.email, accounts.doctor.otp, accounts.doctor.password);
  await expect(page.getByRole("heading", { name: "Your queue" })).toBeVisible();
  // The nurse's readings are on the queue before the patient is called.
  await expect(page.getByText("BP 150/92")).toBeVisible();
  await expect(page.getByText(/Updated .* by /).first()).toBeVisible();
  await expect(page.getByText("Fever and sore throat")).toBeVisible();
  await page.getByRole("button", { name: `Call ${patientName}` }).click();
  await page.waitForURL(encounterUrl);
  await expect(page.getByLabel("Allergies").first()).toContainText("Penicillin");
  await expect(page.getByText("Came in shivering")).toBeVisible();
  await expect(page.getByLabel("Chief complaint")).toHaveValue("Fever and sore throat");

  await page.getByLabel("Chief complaint").fill("Sore throat and fever for two days");
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(page.getByText("Notes saved")).toBeVisible();

  await page.getByRole("searchbox", { name: "Search diagnoses" }).fill("J02");
  await page.getByRole("button", { name: /J02\.9/ }).click();
  await expect(page.getByText("Primary", { exact: true })).toBeVisible();

  // The allergy check fires as soon as the medicine is chosen.
  await page.getByRole("searchbox", { name: "Search medicines" }).fill("Clavulan");
  await page.getByRole("button", { name: /Amoxicillin \+ Clavulanate 625/ }).click();
  await expect(page.getByText("Recorded allergy: Penicillin (severe).")).toBeVisible();
  await expect(page.getByLabel("Reason to prescribe despite the warning")).toBeVisible();
  await page.getByRole("button", { name: "Choose another medicine" }).click();

  await page.getByRole("searchbox", { name: "Search medicines" }).fill("Paracetamol 650");
  await page.getByRole("button", { name: /Paracetamol 650/ }).click();
  await expect(page.getByText("No allergy or interaction found")).toBeVisible();
  await page.getByRole("button", { name: "Add to prescription" }).click();
  await expect(page.getByText("1. Paracetamol 650")).toBeVisible();

  await page.locator('select[name="testId"]').selectOption({ label: "Haemoglobin · Blood (EDTA)" });
  await page.getByRole("button", { name: "Order", exact: true }).click();
  await expect(page.getByText("Awaiting result")).toBeVisible();

  // The button is in the header and again at the end of the notes; either one signs.
  const sign = page.getByRole("button", { name: "Sign & finalise" });
  await expect(sign).toHaveCount(2);
  await sign.last().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Sign & finalise" }).click();
  await expect(page.getByText("Consultation signed")).toBeVisible();
  await expect(page.getByText(/This record can no longer be changed/)).toBeVisible();
  await expect(page.getByLabel("Chief complaint")).toHaveCount(0);

  const pdf = await page.request.get(`${encounterUrl}/prescription`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
});

test("The next consultation offers what this doctor usually writes", async () => {
  const page = doctorPage;
  await page.goto("/today");
  await page.getByRole("button", { name: /Call Unknown male/ }).click();
  await page.waitForURL(/\/encounters\/[0-9a-f-]+$/);
  await expect(page.getByText("Frequently used")).toBeVisible();
  await expect(page.getByRole("button", { name: /J02\.9/ })).toBeVisible();
  await expect(page.getByText("Frequently ordered")).toBeVisible();
  await expect(page.getByRole("button", { name: "Haemoglobin", exact: true })).toBeVisible();

  // A suggestion fills the form and still goes through the safety check.
  await expect(page.getByText("Frequently prescribed")).toBeVisible();
  await page.getByRole("button", { name: /Paracetamol 650/ }).click();
  await expect(page.getByText("No allergy or interaction found")).toBeVisible();
  await expect(page.locator('input[name="dose"]')).not.toHaveValue("");
  await page.getByRole("button", { name: "Choose another medicine" }).click();
});

test("Nurse can read the signed prescription but not change it", async () => {
  const page = nursePage;
  await page.goto(encounterUrl);
  await expect(page.getByText("1. Paracetamol 650")).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Search medicines" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add to prescription" })).toHaveCount(0);
});

test("Lab technician enters the result; it waits on the doctor's screen until read", async () => {
  const page = labPage;
  await clinicFirstSignIn(page, clinicCode, accounts.lab.email, accounts.lab.otp, accounts.lab.password, "**/lab");
  await expect(page.getByRole("cell", { name: "Haemoglobin" })).toBeVisible();
  await page.getByRole("link", { name: "Enter result" }).click();
  await page.waitForURL(/\/lab\/orders\/[0-9a-f-]+$/);

  // The test's own parameter, checked against this patient's range as it is typed.
  await expect(page.getByText("12 - 15")).toBeVisible();
  await page.getByLabel("Haemoglobin result").fill("10.2");
  await expect(page.getByText("Low", { exact: true })).toBeVisible();

  // A parameter that is not on the test, added on the spot.
  await page.getByRole("button", { name: "Add parameter" }).click();
  await page.getByLabel("Parameter name").fill("Sample colour");
  await page.getByLabel("Sample colour result").fill("Pale");
  await page.getByLabel("Flag").selectOption("abnormal");

  // A supporting document; a file that only claims to be a PDF is refused.
  const upload = page.getByLabel("Upload a supporting document");
  await upload.setInputFiles({ name: "fake.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html>not a pdf</html>") });
  await expect(page.getByText("Upload a PDF, JPG or PNG file.")).toBeVisible();
  const scan = await PDFDocument.create();
  scan.addPage([300, 300]);
  await upload.setInputFiles({ name: "machine printout.pdf", mimeType: "application/pdf", buffer: Buffer.from(await scan.save()) });
  await expect(page.getByRole("link", { name: "machine printout.pdf" })).toBeVisible();
  // What was typed survives the upload.
  await expect(page.getByLabel("Haemoglobin result")).toHaveValue("10.2");

  await page.getByRole("button", { name: "Save result" }).click();
  await expect(page.getByText("Result sent to the doctor")).toBeVisible();
  await expect(page.getByRole("link", { name: "Print report" })).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "Sample colour" })).toBeVisible();

  const documentUrl = await page.getByRole("link", { name: "machine printout.pdf" }).getAttribute("href");
  const opened = await page.request.get(documentUrl!);
  expect(opened.headers()["content-type"]).toBe("application/pdf");
  expect(opened.headers()["cache-control"]).toContain("no-store");

  // A printable report, and the history; a lab technician has no consultation access.
  const report = await page.request.get(`/lab/report/${new URL(encounterUrl).pathname.split("/").pop()}`);
  expect(report.status()).toBe(200);
  expect(report.headers()["content-type"]).toContain("application/pdf");
  expect((await PDFDocument.load(await report.body())).getPageCount()).toBe(2); // the report, then the printout
  await page.getByRole("link", { name: "History" }).click();
  await page.waitForURL(/\/lab\/patients\/[0-9a-f-]+$/);
  await expect(page.getByRole("rowheader", { name: /Haemoglobin/ })).toContainText("g/dL");
  await expect(page.getByRole("cell", { name: "10.2 L" })).toBeVisible();

  await doctorPage.goto("/today");
  const unread = doctorPage.locator("section", { has: doctorPage.getByRole("heading", { name: "Unread results" }) });
  await expect(unread).toContainText("Haemoglobin");
  await expect(unread).toContainText("10.2");
  await expect(unread).toContainText("1 document attached");
  await unread.getByRole("button", { name: "Mark read" }).click();
  await expect(unread).toContainText("Nothing new");
});

test("Clinic Admin edits the medicine list, and reads consultations without writing them", async () => {
  const page = adminPage;
  await page.goto("/settings/catalog");
  await page.getByRole("button", { name: "Add item" }).click();
  await page.getByLabel("Name (as prescribed)").fill(`Zinc ${suffix}`);
  await page.getByLabel(/^Generic name/).fill("Zinc sulphate");
  await page.getByLabel("Strength / size").fill("20 mg");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Item added")).toBeVisible();
  await expect(page.getByText(`Zinc ${suffix}`)).toBeVisible();

  await page.goto(encounterUrl);
  await expect(page.getByText("Sore throat and fever for two days")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Private note" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add amendment" })).toHaveCount(0);

  // The clinic connects its own AI accounts (placeholders: no photo is read in the tests).
  // The keys are never shown again, only their last 4 characters.
  await page.goto("/settings/ai");
  await expect(page.getByText("Not connected")).toHaveCount(2);
  await page.getByLabel("OpenAI API key").fill("sk-e2e-placeholder-not-a-real-key-0001");
  await page.getByLabel("Gemini API key").fill("AIza-e2e-placeholder-not-a-real-key-0002");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("AI settings saved")).toBeVisible();
  await expect(page.getByText("Connected · …0001")).toBeVisible();
  await expect(page.getByText("Connected · …0002")).toBeVisible();
  await expect(page.getByLabel("OpenAI API key")).toHaveValue("");
  await expect(page.locator("body")).not.toContainText("placeholder-not-a-real-key");
});

test("Receptionist bills the finished visit; a double-click records one payment", async () => {
  const page = deskPage;
  await page.goto("/billing");
  await page.getByRole("button", { name: `Bill ${patientName}` }).click();
  await page.waitForURL(/\/billing\/[0-9a-f-]+$/);
  await expect(page.getByRole("cell", { name: /^General consultation/ })).toBeVisible();
  await expect(page.getByRole("cell", { name: /^Haemoglobin/ })).toBeVisible();

  await page.getByRole("button", { name: "Take payment" }).click();
  await page.getByLabel("Paid by").selectOption("upi");
  await page.getByLabel("Reference").fill(`UPI-${suffix}`);
  await page.getByRole("button", { name: "Record payment" }).dblclick();
  await expect(page.getByText("Payment recorded").first()).toBeVisible();
  // The status badge (the totals list also has a "Paid" row).
  await expect(page.locator("span").filter({ hasText: /^Paid$/ })).toBeVisible();

  const payments = page.locator("section", { has: page.getByRole("heading", { name: "Payments" }) }).locator("li");
  await expect(payments).toHaveCount(1);
  await expect(payments.first()).toContainText(`UPI-${suffix}`);

  const pdf = await page.request.get(`${page.url()}/pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
});

test("Pharmacist stocks the shelf, fills the prescription once, and sells over the counter", async () => {
  const page = pharmPage;
  await clinicFirstSignIn(page, clinicCode, accounts.pharm.email, accounts.pharm.otp, accounts.pharm.password, "**/pharmacy");

  // A selling price for the medicine (the clinic's own list).
  await page.goto("/settings/catalog?tab=medicines&q=Paracetamol+650");
  await page.locator("tr", { hasText: "Paracetamol 650" }).first().locator("button").first().click();
  await page.getByLabel("Price per unit").fill("2.50");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Item updated")).toBeVisible();

  // Opening stock.
  const expiry = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
  await page.goto("/pharmacy/stock");
  await page.getByRole("link", { name: /^Paracetamol 650/ }).click();
  await page.getByRole("button", { name: "Add stock" }).click();
  await page.getByLabel("Batch number").fill(`E2E-${suffix}`);
  await page.getByLabel("Expiry").fill(expiry);
  await page.getByLabel("Quantity (units)").fill("100");
  await page.getByRole("button", { name: "Add stock" }).last().click();
  await expect(page.getByText("Stock added")).toBeVisible();

  // Fill the doctor's prescription: allergies shown, quantity from the course, one sale even on a double-click.
  await page.goto("/pharmacy");
  await page.locator("tr", { hasText: patientName }).getByRole("link", { name: "Fill" }).click();
  await expect(page.getByLabel("Allergies")).toContainText("Penicillin");
  await expect(page.getByLabel("Quantity of Paracetamol 650")).toHaveValue("9");

  // The patient buys 2 of the 3 days: the quantity follows the days.
  await page.getByLabel("Days of Paracetamol 650").fill("2");
  await expect(page.getByLabel("Quantity of Paracetamol 650")).toHaveValue("6");
  await expect(page.getByText("3 left on the prescription for a later visit.")).toBeVisible();
  await page.getByLabel("Note on any change").fill("Buying the rest later");
  await page.getByRole("button", { name: /Dispense & take/ }).dblclick();
  await page.waitForURL(/\/pharmacy\/sales\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: "₹15.00" })).toBeVisible();
  await expect(page.getByText("Dosage changed")).toBeVisible();
  await expect(page.getByText(/Doctor wrote Paracetamol 650/)).toBeVisible();

  // Back later, giving their name: the last day is still open. 3 x ₹2.50 rounds to ₹8.
  await page.goto(`/pharmacy?q=${encodeURIComponent(patientName)}`);
  const found = page.locator("section", { has: page.getByRole("heading", { name: /^Prescriptions for/ }) });
  await expect(found.locator("tr", { hasText: patientName })).toContainText("Part filled");
  await found.getByRole("link", { name: "Fill" }).click();
  await expect(page.getByRole("heading", { name: "Given so far" })).toBeVisible();
  await expect(page.getByLabel("Quantity of Paracetamol 650")).toHaveValue("3");
  await page.getByRole("button", { name: /Dispense & take/ }).click();
  await page.waitForURL(/\/pharmacy\/sales\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: "₹8.00" })).toBeVisible();

  await page.goto("/pharmacy");
  await expect(page.locator("tr", { hasText: patientName })).toHaveCount(0);
  const sales = page.locator("section", { has: page.getByRole("heading", { name: "Today's sales" }) }).locator("li");
  await expect(sales).toHaveCount(2);

  // Over the counter.
  await page.getByRole("link", { name: "New sale" }).click();
  await page.getByRole("searchbox", { name: "Search stock" }).fill("Paracetamol 650");
  await page.getByRole("button", { name: /Paracetamol 650/ }).click();
  await page.getByLabel("Quantity of Paracetamol 650").fill("2");
  await page.getByRole("button", { name: "Complete sale" }).click();
  await page.waitForURL(/\/pharmacy\/sales\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: "₹5.00" })).toBeVisible();

  await page.goto("/pharmacy/stock");
  await expect(page.locator("tr", { hasText: "Paracetamol 650" }).first()).toContainText("89");
});

test("Pharmacist types in supplier bills: a new consumable, another supplier's spelling remembered, opening stock imported", async () => {
  const page = pharmPage;
  const asha = `Asha Distributors ${suffix}`;
  const bharat = `Bharat Surgicals ${suffix}`;
  const needle = `Clinic needle ${suffix}`;
  const respelt = `Needle clinic ${suffix}`;

  await page.goto("/pharmacy/purchases");
  for (const name of [asha, bharat]) {
    await page.getByRole("button", { name: "Add supplier" }).click();
    await page.getByLabel("Name").fill(name);
    await page.getByRole("button", { name: "Add supplier" }).last().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText(name)).toBeVisible();
  }

  // Bill 1: a needle the clinic has never stocked, added from the bill itself.
  await page.getByRole("link", { name: "Enter a supplier bill" }).click();
  await page.getByLabel("Supplier").selectOption({ label: asha });
  await page.getByLabel("Bill number").fill(`A-${suffix}`);
  await page.getByLabel("Item, line 1").fill(needle);
  await page.getByRole("button", { name: `Add “${needle}” as a new item` }).click();
  const dialog = page.getByRole("dialog", { name: "Add a new item" });
  await dialog.getByLabel("Type").selectOption("consumable");
  await dialog.getByLabel("Units per pack").fill("100");
  await dialog.getByRole("button", { name: "Add item" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByLabel("Batch, line 1").fill("ND1");
  await page.getByLabel("Expiry, line 1").fill("12/30");
  await page.getByLabel("Quantity, line 1").fill("2");
  await expect(page.getByLabel("Units per pack, line 1")).toHaveValue("100");
  await page.getByLabel("Rate, line 1").fill("120");
  await page.getByLabel("GST, line 1").selectOption("18");

  // Line 2: an existing medicine, in strips of 15, priced from its MRP.
  await page.getByRole("button", { name: "Add line" }).click();
  await page.getByLabel("Item, line 2").fill("Paracetamol 650");
  await page.getByRole("option", { name: /^Paracetamol 650/ }).click();
  await page.getByLabel("Batch, line 2").fill("PB1");
  await page.getByLabel("Expiry, line 2").fill("06/29");
  await page.getByLabel("Quantity, line 2").fill("5");
  await page.getByLabel("Units per pack, line 2").fill("15");
  await page.getByLabel("Rate, line 2").fill("30");
  await page.getByLabel("MRP, line 2").fill("45");
  // 2 x 120 + 18% GST, and 5 x 30 + 12% GST.
  await expect(page.getByText("₹451.20", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save bill & add to stock" }).dblclick();
  await page.waitForURL(/\/pharmacy\/purchases\/bills\/[0-9a-f-]+$/);
  await expect(page.getByText("2 lines · 275 units added to stock")).toBeVisible();

  // Bill 2: another supplier writes the same needle differently; it is found and the spelling remembered.
  await page.goto("/pharmacy/purchases/bills/new");
  await page.getByLabel("Supplier").selectOption({ label: bharat });
  await page.getByLabel("Bill number").fill(`B-${suffix}`);
  await page.getByLabel("Item, line 1").fill(respelt);
  await page.getByRole("option", { name: new RegExp(`^${needle}`) }).click();
  await expect(page.getByLabel(`Remember “${respelt}” as another name for ${needle}`)).toBeChecked();
  await page.getByLabel("Batch, line 1").fill("ND2");
  await page.getByLabel("Expiry, line 1").fill("12/31");
  await page.getByLabel("Quantity, line 1").fill("1");
  await page.getByLabel("Rate, line 1").fill("118");
  await page.getByRole("button", { name: "Save bill & add to stock" }).click();
  await expect(page.getByText(`Remembered: ${respelt} → ${needle}`)).toBeVisible();
  await page.waitForURL(/\/pharmacy\/purchases\/bills\/[0-9a-f-]+$/);
  await expect(page.getByText(`On the bill: “${respelt}”`)).toBeVisible();

  // Next time that spelling is matched by name.
  await page.goto("/pharmacy/purchases/bills/new");
  await page.getByLabel("Item, line 1").fill(respelt);
  await expect(page.getByRole("option", { name: new RegExp(`Known as “${respelt}”`) })).toBeVisible();

  await page.goto("/pharmacy/stock");
  const row = page.locator("tr", { hasText: needle });
  await expect(row).toContainText("Consumable");
  await expect(row).toContainText("300");

  // Opening stock from the old software's export: shown for review, corrected, checked, then all in.
  await page.getByRole("link", { name: "Import items & stock" }).click();
  // The clinic connected both AIs (Clinic Admin, above): photos can be read by either, and the choice is remembered.
  await expect(page.getByLabel("Photo or screenshot")).toBeAttached();
  await page.getByText("Gemini", { exact: true }).click();
  await page.reload();
  await expect(page.getByRole("radio", { name: "Gemini" })).toBeChecked();
  await page.getByLabel("CSV file").setInputFiles({
    name: "opening.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`name,type,batch_no,expiry_date,quantity\nCotton roll ${suffix},consumable,CR1,12/2030,45\n${respelt},,ND3,12/2031,25\n`),
  });
  await expect(page.getByLabel("Name, row 1")).toHaveValue(`Cotton roll ${suffix}`);
  await page.getByLabel("Quantity, row 1").fill("40"); // the shelf has 40, not the 45 in the file
  await page.getByLabel("Single units").check();
  await page.getByRole("button", { name: "Check rows" }).click();
  await expect(page.getByText("All 2 rows are valid")).toBeVisible();
  await page.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(page.getByText("Imported: 1 new items, 2 batches, 65 units")).toBeVisible();
  await page.goto("/pharmacy/stock");
  await expect(page.locator("tr", { hasText: `Cotton roll ${suffix}` })).toContainText("40");
  await expect(page.locator("tr", { hasText: needle })).toContainText("325");

  // Sold by the strip, at the strip's MRP from the bill (₹45 for 15), or loose.
  await page.goto("/pharmacy/sale");
  await page.getByRole("searchbox", { name: "Search stock" }).fill("Paracetamol 650");
  await page.getByRole("button", { name: /Paracetamol 650/ }).click();
  await page.getByLabel("Sell Paracetamol 650 as").selectOption("pack");
  await page.getByLabel("Quantity of Paracetamol 650").fill("1");
  await expect(page.getByText("₹45.00 per strip · 15 tablets")).toBeVisible();
  await page.getByRole("button", { name: "Complete sale" }).click();
  await page.waitForURL(/\/pharmacy\/sales\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: "₹45.00" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "1 strip (15 tablets)" })).toBeVisible();
});

test("The Indian medicine list: find a brand, add it, and use it straight from a supplier bill", async () => {
  const page = pharmPage;
  await page.goto("/settings/catalog?tab=medicines");
  await page.getByRole("button", { name: "Add from Indian medicine list" }).click();
  await page.getByRole("searchbox", { name: "Search the Indian medicine list" }).fill("Azithral 500");
  const list = page.getByRole("list", { name: "Medicines in the list" });
  await list.getByRole("button", { name: "Add Azithral 500 Tablet" }).first().click();
  await expect(list.locator("li").filter({ hasText: "In your list" }).first()).toContainText("Azithral 500 Tablet");
  await page.keyboard.press("Escape");
  await page.goto("/settings/catalog?tab=medicines&q=Azithral");
  await expect(page.getByRole("cell", { name: /Azithral 500 Tablet/ }).first()).toBeVisible();

  // Not yet in the clinic's list: picked from the medicine list on the bill itself.
  await page.goto("/pharmacy/purchases/bills/new");
  await page.getByLabel("Item, line 1").fill("Augmentin 625 Duo");
  await page.getByRole("listbox", { name: "Medicine list matches for item, line 1" }).getByRole("option").first().click();
  await expect(page.getByLabel("Units per pack, line 1")).toHaveValue("10");
  await expect(page.getByText("Augmentin 625 Duo Tablet").first()).toBeVisible();
});

test("Pharmacist gives a discount, sells on account, takes a return, collects the balance, and the reports agree", async () => {
  const page = pharmPage;
  const buyer = `Lakshmi Stores ${suffix}`;
  await page.goto("/pharmacy/sale");
  await page.getByRole("searchbox", { name: "Search stock" }).fill("Paracetamol 650");
  await page.getByRole("button", { name: /Paracetamol 650/ }).click();
  await page.getByLabel("Quantity of Paracetamol 650").fill("10");
  await page.getByLabel(/^Discount/).fill("1");
  await expect(page.getByText("Taxable value")).toBeVisible();

  // A named customer, added at the counter, buying on account.
  await page.getByRole("searchbox", { name: "Find a customer" }).fill(buyer);
  await page.getByRole("button", { name: `New customer “${buyer}”` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Add customer" }).click();
  await expect(page.getByRole("button", { name: "Remove customer" })).toBeVisible();
  await page.getByLabel("Paid by").selectOption("credit");
  await page.getByRole("button", { name: "Complete sale" }).click();
  await page.waitForURL(/\/pharmacy\/sales\/[0-9a-f-]+$/);
  await expect(page.getByText(/Tax invoice/).first()).toBeVisible();
  await expect(page.getByText("CGST", { exact: true })).toBeVisible();

  // Two tablets come back: a credit note to the account, stock back in the batch.
  await page.getByRole("button", { name: "Return items" }).click();
  await page.getByLabel(/^Return quantity of Paracetamol 650/).fill("2");
  await page.getByPlaceholder("e.g. Doctor changed the medicine").fill("Not needed");
  await page.getByRole("button", { name: "Take back & refund" }).click();
  await page.waitForURL(/\/pharmacy\/returns\/[0-9a-f-]+$/);
  await expect(page.getByText(/^CN\/\d{4}\/\d{6} · Credit note$/)).toBeVisible();
  await expect(page.getByText(/credited to the account/)).toBeVisible();
  const note = await page.request.get(`${page.url()}/pdf`);
  expect(note.headers()["content-type"]).toContain("application/pdf");

  // The balance is collected.
  await page.goto("/pharmacy/accounts");
  await page.getByRole("link", { name: new RegExp(buyer) }).click();
  await expect(page.getByText(/^Owes ₹/)).toBeVisible();
  await page.getByRole("button", { name: "Receive payment" }).click();
  await page.getByRole("dialog").getByLabel("Method").selectOption("upi");
  await page.getByRole("dialog").getByRole("button", { name: "Receive" }).click();
  await expect(page.getByText("Payment received")).toBeVisible();
  await expect(page.getByText("Nothing owed")).toBeVisible();

  // GST summary and GSTR-1, and an audited CSV.
  await page.goto("/pharmacy/reports?view=gst");
  await expect(page.getByRole("heading", { name: "Output tax by rate" })).toBeVisible();
  const csv = await page.request.get("/pharmacy/reports/export?view=gst&section=output-rate");
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect(await csv.text()).toContain("GST %");
  await page.getByRole("link", { name: "GSTR-1" }).click();
  await expect(page.getByRole("heading", { name: "12 · HSN summary" })).toBeVisible();
});

test("Pharmacist sends stock back to the supplier, plans a reorder and prints shelf labels", async () => {
  const page = pharmPage;
  await page.goto("/pharmacy/purchases");
  await page.getByRole("link", { name: "Return to supplier" }).click();
  await page.getByLabel("Supplier").selectOption({ label: `Asha Distributors ${suffix}` });
  await page.getByLabel(/^Units of /).first().fill("1");
  await page.getByPlaceholder("e.g. Expired, damaged in transit").fill("Damaged");
  await page.getByRole("button", { name: "Return & issue debit note" }).click();
  await page.waitForURL(/\/pharmacy\/purchases\/returns\/[0-9a-f-]+$/);
  await expect(page.getByText(/^DN\/\d{4}\/\d{6} · Debit note$/)).toBeVisible();

  await page.goto("/pharmacy/reorder");
  await expect(page.getByRole("heading", { name: "Reorder" })).toBeVisible();

  await page.goto("/pharmacy/stock/labels");
  await page.getByLabel(/^Label Paracetamol 650/).check();
  const href = await page.getByRole("link", { name: "Labels PDF" }).getAttribute("href");
  const labels = await page.request.get(href!);
  expect(labels.headers()["content-type"]).toContain("application/pdf");
});

test("A pharmacy moves over: strips load once and match, the shelf is counted blind, dues and an old bill carry across", async () => {
  const page = pharmPage;
  const dolo = `Dolo move ${suffix}`;
  const rack = `M${suffix}`.slice(0, 20);
  const file = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
  const header = "name,generic_name,form,units_per_pack,mrp,rack,batch_no,expiry_date,quantity,unit_cost";
  const closing = [header, `${dolo},Paracetamol,tablet,15,30.00,${rack},DM1,31/12/2030,20:5,12.35`, `${dolo},Paracetamol,tablet,15,34.00,${rack},DM2,31/03/2031,10,13.10`].join("\n");

  // Nothing can be checked until the file's quantities are explained.
  await page.goto("/pharmacy/stock/import");
  await page.getByLabel("CSV file").setInputFiles(file("closing.csv", closing));
  await expect(page.getByRole("button", { name: "Check rows" })).toBeDisabled();
  await page.getByLabel("Packs or strips").check();
  await page.getByRole("button", { name: "Check rows" }).click();
  await expect(page.getByText("20 strips and 5 loose of 15 = 305 tablets")).toBeVisible();
  await page.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(page.getByText("Imported: 1 new items, 2 batches, 455 units")).toBeVisible();

  // The same file again adds nothing, and comparing it finds every batch.
  await page.getByLabel("CSV file").setInputFiles(file("closing.csv", closing));
  await page.getByLabel("Packs or strips").check();
  await page.getByRole("button", { name: "Check rows" }).click();
  // The problem is shown on the row it is about.
  await expect(page.getByText(/Loading it again would add to that/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Import \d+ rows$/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Compare with stock here" }).click();
  await expect(page.getByRole("status").filter({ hasText: "batches" })).toContainText("2 batches match");

  // The closing stock report agrees with the file, batch by batch.
  await page.goto("/pharmacy/reports?view=stock");
  await expect(page.locator("tr", { hasText: "DM1" })).toContainText("20 + 5");

  // Each batch at its own MRP.
  await page.goto("/pharmacy/sale");
  await page.getByRole("searchbox", { name: "Search stock" }).fill(dolo);
  await page.getByRole("button", { name: new RegExp(dolo) }).click();
  await page.getByLabel(`Sell ${dolo} as`).selectOption("pack");
  await expect(page.getByText(/₹30\.00 per strip/)).toBeVisible();
  await page.getByLabel(`Batch for ${dolo}`).selectOption({ index: 1 });
  await expect(page.getByText(/₹34\.00 per strip/)).toBeVisible();

  // A blind count: the expected figure is nowhere on the page.
  await page.goto("/pharmacy/stock/counts");
  await page.getByLabel("Rack").selectOption(rack);
  await page.getByRole("button", { name: "Count this rack" }).click();
  await expect(page.getByText("Count what is on the shelf")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("305");
  await page.getByLabel(`Count of ${dolo} batch DM1`).fill("300");
  await page.getByLabel(`Count of ${dolo} batch DM2`).fill("150");
  await page.getByRole("button", { name: "Finish counting" }).click();
  await expect(page.getByText("Counted 300, system 305")).toBeVisible();
  await expect(page.getByRole("button", { name: "Post count" })).toBeDisabled();
  await page.getByLabel(`Why ${dolo} batch DM1 differs`).selectOption("unexplained");
  await page.getByRole("button", { name: "Post count" }).click();
  await expect(page.getByText("Posted: 1 batches corrected")).toBeVisible();

  // Dues carry over, in totals to set beside the old report.
  const buyer = `Sunrise ${suffix}`;
  await page.goto("/pharmacy/accounts/opening");
  await page.getByLabel("CSV file").setInputFiles(file("dues.csv", `type,name,amount,reference\ncustomer,${buyer},12500.00,\nsupplier,Apollo ${suffix},86400.50,INV-1\n`));
  await page.getByRole("button", { name: "Check file" }).click();
  await expect(page.getByRole("status").filter({ hasText: "rows are valid" })).toContainText("1 customer owing");
  await page.getByRole("button", { name: "Import 2 rows" }).click();
  await expect(page.getByText("Opening balances imported")).toBeVisible();
  await page.goto("/pharmacy/accounts");
  await expect(page.locator("tr", { hasText: buyer })).toContainText("12,500.00");

  // Something sold on the old software comes back.
  await page.goto("/pharmacy/returns/old-bill");
  await page.getByLabel("Bill number").fill(`OLD-${suffix}`);
  await page.getByLabel("Bill date").fill("2026-01-20");
  await page.getByLabel("Item returned").fill(dolo);
  await page.getByRole("button", { name: new RegExp(dolo) }).click();
  await page.getByLabel("Batch").fill("DM1");
  await page.getByLabel("Expiry").fill("12/30");
  await page.getByLabel("Units returned").fill("15");
  await page.getByLabel("Amount refunded").fill("30");
  await page.getByLabel("Reason").fill("Course changed");
  await page.getByRole("button", { name: "Issue credit note" }).click();
  await expect(page.getByText(`OLD-${suffix}`.toUpperCase()).first()).toBeVisible();
  await page.goto("/pharmacy/reports?view=stock");
  await expect(page.locator("tr", { hasText: "DM1" })).toContainText("315");
});

test("Inpatient: beds set up, patient admitted, part payment, discharge and a signed summary with the balance shown", async () => {
  // The Clinic Admin sets up beds and leaves hourly billing on.
  const admin = adminPage;
  await admin.goto("/settings/inpatient");
  await admin.getByRole("button", { name: "Add category" }).click();
  await admin.getByRole("dialog").getByLabel("Name").fill("General");
  await admin.getByRole("dialog").getByLabel("Price per day").fill("2400");
  await admin.getByRole("button", { name: "Save category" }).click();
  await expect(admin.getByText("Category saved")).toBeVisible();
  await admin.getByRole("button", { name: "Add bed" }).click();
  await admin.getByRole("dialog").getByLabel("Bed number").fill("A-1");
  await admin.getByRole("dialog").getByLabel("Ward").fill("Ward A");
  await admin.getByRole("dialog").getByLabel("Category").selectOption({ label: "General" });
  await admin.getByRole("button", { name: "Save bed" }).click();
  await expect(admin.getByText("Bed saved")).toBeVisible();
  await admin.getByRole("button", { name: "Save", exact: true }).click();
  await expect(admin.getByText("Inpatient settings saved")).toBeVisible();

  // Reception admits a patient, backdated so the charge is visible straight away.
  const desk = deskPage;
  await desk.goto(`/inpatient?q=${encodeURIComponent(patientName)}`);
  await desk.getByRole("link", { name: "Admit" }).first().click();
  await desk.waitForURL(/\/inpatient\/admit/);
  await desk.getByLabel("Reason for admission").fill("Dengue with low platelets");
  await desk.getByLabel("Consultant").selectOption({ index: 1 });
  await desk.getByLabel("Bed").selectOption({ index: 1 });
  await desk.getByRole("button", { name: "Admit patient" }).click();
  await desk.waitForURL(/\/inpatient\/[0-9a-f-]+$/);
  const stayUrl = desk.url();
  await expect(desk.getByText("24 h (1 day)")).toBeVisible();
  await expect(desk.getByText("₹2,400.00").first()).toBeVisible();

  // Advance, then a charge.
  await desk.getByRole("button", { name: "Take payment" }).click();
  await desk.getByRole("dialog").getByLabel("Amount").fill("1000");
  await desk.getByRole("dialog").getByRole("button", { name: "Record" }).dblclick();
  await expect(desk.getByText("Payment recorded")).toBeVisible();
  await desk.getByRole("button", { name: "Add charge" }).click();
  await desk.getByRole("dialog").getByLabel("Description").fill("Consultant round");
  await desk.getByRole("dialog").getByLabel("Amount each").fill("500");
  await desk.getByRole("dialog").getByRole("button", { name: "Add charge" }).click();
  await expect(desk.getByText("Charge added")).toBeVisible();
  await desk.reload();
  await expect(desk.getByText("₹1,900.00").first()).toBeVisible(); // 2,400 + 500 - 1,000

  // Not in the outpatient queue.
  await desk.goto("/queue");
  await expect(desk.getByRole("link", { name: patientName })).toHaveCount(0);

  // The pharmacy charges a medicine to the stay.
  await pharmPage.goto("/pharmacy/sale");
  await pharmPage.getByRole("searchbox", { name: "Search stock" }).fill("Paracetamol 650");
  await pharmPage.getByRole("button", { name: /Paracetamol 650/ }).click();
  await pharmPage.getByLabel("Paid by").selectOption("inpatient");
  await pharmPage.getByLabel("Admitted patient").selectOption({ index: 1 });
  await pharmPage.getByRole("button", { name: "Complete sale" }).click();
  await pharmPage.waitForURL(/\/pharmacy\/sales\/[0-9a-f-]+$/);
  await expect(pharmPage.getByText(/On the inpatient bill/)).toBeVisible();

  // Discharged with a balance due: nothing is held back.
  await desk.goto(stayUrl);
  await expect(desk.getByText(/Pharmacy S\//)).toBeVisible();
  await desk.getByRole("button", { name: "Discharge" }).click();
  await expect(desk.getByRole("dialog")).toContainText("is still due");
  await desk.getByRole("dialog").getByRole("button", { name: "Discharge patient" }).click();
  await expect(desk.getByText("Patient discharged")).toBeVisible();
  const bill = await desk.request.get(`${stayUrl}/bill`);
  expect(bill.headers()["content-type"]).toContain("application/pdf");

  // The doctor reviews the draft and signs.
  const doctor = doctorPage;
  await doctor.goto(`${stayUrl}/summary`);
  await doctor.getByRole("button", { name: "Draft from the record" }).click();
  await expect(doctor.getByLabel("Reason for admission")).toHaveValue("Dengue with low platelets");
  await doctor.getByRole("button", { name: "Sign & lock" }).click();
  await expect(doctor.getByText(/Fill in before signing: Condition at discharge/)).toBeVisible();
  await doctor.getByLabel("Condition at discharge").fill("Stable, platelets rising");
  await doctor.getByRole("button", { name: "Sign & lock" }).click();
  await expect(doctor.getByText(/This summary can no longer be changed/)).toBeVisible();
  const summary = await doctor.request.get(`${stayUrl}/summary/pdf`);
  expect(summary.headers()["content-type"]).toContain("application/pdf");
});

test("Hospital modules follow the plan one by one, and HMS Inpatient wins over the CMS one", async ({ page }) => {
  const nav = adminPage.getByRole("navigation", { name: "Main" });
  const tick = async (changes: Record<string, boolean>, check?: () => Promise<void>) => {
    await page.goto("/platform/plans");
    await page.locator("section, article, div").filter({ hasText: `E2E Full ${suffix}` }).filter({ has: page.getByRole("button", { name: "Edit" }) }).last().getByRole("button", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog");
    for (const [key, on] of Object.entries(changes)) await dialog.locator(`input[name="modules[]"][value="${key}"]`).setChecked(on);
    await check?.();
    await dialog.getByRole("button", { name: "Save plan" }).click();
    await expect(dialog).toBeHidden();
  };
  const status = async (path: string) => (await adminPage.goto(path))?.status();
  const stay = async () => {
    await adminPage.goto("/inpatient?show=discharged");
    await adminPage.getByRole("link", { name: new RegExp(patientName) }).first().click();
    await adminPage.waitForURL(/\/inpatient\/[0-9a-f-]+$/);
  };

  await operatorSignIn(page);
  for (const path of ["/emergency", "/beds", "/nursing", "/notifications", "/settings/hospital"]) expect(await status(path), path).toBe(403);

  // One module on its own: only its page opens.
  await tick({ hms_housekeeping: true });
  expect(await status("/housekeeping")).toBe(200);
  expect(await status("/beds")).toBe(403);
  await expect(nav.getByRole("link", { name: "Housekeeping" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Bed board" })).toHaveCount(0);
  await stay();
  await expect(adminPage.getByRole("link", { name: "Care plan" })).toHaveCount(0);

  // Bed board brings HMS Inpatient with it; with both ticked the ward chart is shown.
  await tick({ hms_beds: true }, async () => {
    await expect(page.getByRole("dialog").locator('input[value="hms_inpatient"]')).toBeChecked();
    await expect(page.getByText("Both Inpatient modules are ticked")).toBeVisible();
  });
  expect(await status("/beds")).toBe(200);
  expect(await status("/nursing")).toBe(403);
  await adminPage.goto("/today");
  await expect(nav.getByRole("link", { name: "Inpatients" })).toHaveCount(1);
  await stay();
  await expect(adminPage.getByRole("link", { name: "Care plan" })).toBeVisible();

  // Off again: HMS Inpatient takes the bed board with it, and the clinic is back on the CMS one.
  await tick({ hms_inpatient: false, hms_housekeeping: false }, async () => {
    await expect(page.getByRole("dialog").locator('input[value="hms_beds"]')).not.toBeChecked();
  });
  expect(await status("/beds")).toBe(403);
  await stay();
  await expect(adminPage.getByRole("link", { name: "Care plan" })).toHaveCount(0);
});

test("Auditor sees who opened a record, and cannot reach any patient screen", async () => {
  const page = auditorPage;
  await clinicFirstSignIn(page, clinicCode, accounts.auditor.email, accounts.auditor.otp, accounts.auditor.password, "**/audit");
  await expect(page.getByRole("heading", { name: "Audit trail" })).toBeVisible();

  await page.getByRole("link", { name: "Record access" }).click();
  await page.waitForURL("**/audit/access");
  await page.getByLabel("Patient record no.").fill("P-000001");
  await page.getByRole("button", { name: "Look up" }).click();
  const people = page.locator("section", { has: page.getByRole("heading", { name: "By person" }) });
  await expect(people).toContainText("Diya Test"); // receptionist opened the record
  await expect(people).toContainText("Dev Test"); // the doctor opened the consultation
  await expect(people).toContainText("Receptionist");

  // Clinical details are withheld even here.
  await page.goto("/audit?action=PRESCRIPTION_ITEM_ADDED");
  await expect(page.getByText("Clinical details withheld").first()).toBeVisible();
  await expect(page.getByText("Paracetamol 650")).toHaveCount(0);

  const csv = await page.request.get("/audit/export?outcome=denied");
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");

  for (const path of ["/patients", "/queue", "/billing", "/pharmacy", "/reports", new URL(encounterUrl).pathname]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(403);
  }
  const pdf = await page.request.get(`${encounterUrl}/prescription`);
  expect(pdf.status()).toBe(403);
});

test("Clinic Admin sees reports", async () => {
  const page = adminPage;
  await page.goto("/reports");
  await expect(page.getByText("Collected", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Collections per day" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "UPI" })).toBeVisible();
});

test("A leave day blocks the doctor's slots, flags existing bookings, and the patient is rescheduled", async () => {
  // Days ahead in the clinic's timezone (onboarded as Asia/Kolkata).
  const clinicDay = (offset: number) => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  const leaveDay = clinicDay(2);
  const newDay = clinicDay(3);

  // Front desk books the patient on what will become a leave day.
  const desk = deskPage;
  await desk.goto("/patients");
  await desk.getByRole("searchbox", { name: "Search patients" }).fill(`Verma${suffix}`);
  await desk.getByRole("button", { name: "Search", exact: true }).click();
  await desk.getByRole("link", { name: patientName }).click();
  await desk.getByRole("link", { name: "Book appointment" }).click();
  await desk.locator('input[name="date"]').fill(leaveDay);
  const slot = desk.locator("button[aria-pressed]").first();
  await expect(slot).toBeVisible();
  const time = (await slot.innerText()).trim();
  await slot.click();
  await desk.getByRole("button", { name: `Book ${time}` }).click();
  await desk.waitForURL(/\/appointments\?date=/);

  // The admin marks that day as leave and is told a booking needs moving.
  const admin = adminPage;
  await admin.goto("/settings/schedules");
  await admin.getByRole("link", { name: "Edit" }).first().click();
  await admin.locator('input[name="date"]').fill(leaveDay);
  await admin.locator('input[name="reason"]').fill("Conference");
  await admin.getByRole("button", { name: "Add leave" }).click();
  await expect(admin.getByText("1 booked appointment needs moving")).toBeVisible();
  await expect(admin.getByText("1 booked: move them")).toBeVisible();

  // Rescheduling offers nothing on the leave day, then moves to the next day.
  await desk.goto(`/appointments?date=${leaveDay}`);
  await desk.getByRole("button", { name: `Reschedule ${patientName}` }).click();
  const dialog = desk.getByRole("dialog");
  await expect(dialog.getByText("No free slots that day")).toBeVisible();
  await dialog.getByLabel("Day").fill(newDay);
  const free = dialog.getByRole("group", { name: "Free slots" }).getByRole("button").first();
  await expect(free).toBeVisible();
  const newTime = (await free.innerText()).trim();
  await free.click();
  await dialog.getByRole("button", { name: `Move to ${newTime}` }).click();
  await expect(desk.getByText(`Moved to ${newDay} at ${newTime}`)).toBeVisible();

  await desk.goto(`/appointments?date=${newDay}`);
  await expect(desk.getByText(patientName)).toBeVisible();
  await admin.reload();
  await expect(admin.getByText("1 booked: move them")).toHaveCount(0);
});

test("WhatsApp: consent first, then a broadcast reaches only patients who agreed", async () => {
  const page = adminPage;
  await page.goto("/settings/messaging");
  await page.getByLabel("Phone number ID").fill("1234567890");
  await page.getByLabel("Access token").fill("e2e-test-token");
  await page.getByText("Messaging on", { exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Messaging settings saved")).toBeVisible();
  await page.getByRole("button", { name: "Add template" }).click();
  await page.getByLabel("Template name").fill("health_camp");
  await page.getByLabel("What the patient reads").fill("Hi {{1}}, free eye check-up this Sunday.");
  await page.getByRole("button", { name: "Add template" }).last().click();
  await expect(page.getByText("Template saved")).toBeVisible();

  // Nobody has agreed yet: nothing can be sent.
  await page.goto("/broadcasts");
  await page.getByLabel("Title (for your records)").fill(`Eye camp ${suffix}`);
  await expect(page.getByLabel("Audience")).toContainText("0 will receive it");
  await expect(page.getByRole("button", { name: "Review and send" })).toBeDisabled();

  // The receptionist records Anika's consent.
  await deskPage.goto("/patients");
  await deskPage.getByRole("searchbox", { name: "Search patients" }).fill(patientName);
  await deskPage.getByRole("button", { name: "Search", exact: true }).click();
  await deskPage.getByRole("link", { name: patientName }).click();
  const consent = deskPage.locator("section", { has: deskPage.getByRole("heading", { name: "Messaging consent" }) });
  await consent.locator("li", { hasText: "clinic updates" }).getByRole("button", { name: "Patient agrees" }).click();
  await expect(deskPage.getByText("Consent recorded")).toBeVisible();

  await page.reload();
  await page.getByLabel("Title (for your records)").fill(`Eye camp ${suffix}`);
  await expect(page.getByLabel("Audience")).toContainText("1 will receive it");
  await page.getByRole("button", { name: "Review and send" }).click();
  await page.getByRole("button", { name: "Send now" }).click();
  await expect(page.getByText("Queued for 1 patients")).toBeVisible();

  // One worker pass (test mode: recorded, not sent to Meta).
  execSync("npm run worker -- --once", { stdio: "ignore" });
  await page.reload();
  await expect(page.locator("tr", { hasText: `Eye camp ${suffix}` })).toContainText("1 sent");
});

test("Import: one bad row means nothing is imported; a clean file imports", async () => {
  const page = adminPage;
  await page.goto("/settings/import");
  const header = "first_name,last_name,sex,age,mobile,consent_reminders";
  const upload = (name: string, rows: string[]) =>
    page.getByLabel("CSV file").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from([header, ...rows].join("\n")) });

  await upload("bad.csv", [`Imran,Q${suffix},male,51,9845071111,yes`, "Broken,Row,dragon,,,"]);
  await page.getByRole("button", { name: "Check file" }).click();
  const problems = page.getByRole("alert").filter({ hasText: "Nothing will be imported" });
  await expect(problems).toContainText("Nothing will be imported until they are fixed");
  await expect(problems).toContainText("Line 3");
  await expect(page.getByRole("button", { name: /^Import \d+ patients$/ })).toHaveCount(0);

  await upload("good.csv", [`Imran,Q${suffix},male,51,9845071111,yes`, `Sana,Q${suffix},female,29,9845072222,no`]);
  await page.getByRole("button", { name: "Check file" }).click();
  await expect(page.getByRole("status").filter({ hasText: "rows are valid" })).toContainText("All 2 rows are valid");
  await page.getByRole("button", { name: "Import 2 patients" }).click();
  await expect(page.getByText("2 patients imported")).toBeVisible();
  await expect(page.locator("tr", { hasText: "good.csv" })).toContainText("2 imported");
});

test("Analyst sees de-identified analytics only; small numbers stay hidden", async () => {
  const page = analystPage;
  await clinicFirstSignIn(page, clinicCode, accounts.analyst.email, accounts.analyst.otp, accounts.analyst.password, "**/analytics");
  await expect(page.getByRole("heading", { name: "Analytics" })).toBeVisible();
  // A handful of patients: the count is hidden, and no name appears anywhere.
  await expect(page.getByText("<5").first()).toBeVisible();
  await expect(page.getByText(patientName)).toHaveCount(0);
  await expect(page.getByText("P-000001")).toHaveCount(0);

  await page.getByRole("link", { name: "Cohorts" }).click();
  await page.getByRole("button", { name: "New cohort" }).click();
  await page.getByLabel("Name", { exact: true }).fill(`Sore throats ${suffix}`);
  await page.getByLabel("Purpose").fill("How often acute pharyngitis is seen this month");
  await page.getByLabel("Diagnosed with (ICD-10 codes or prefixes)").fill("J02");
  await page.getByRole("button", { name: "Create cohort" }).click();
  await page.waitForURL(/\/analytics\/cohorts\/[0-9a-f-]+$/);
  await page.getByRole("button", { name: "Run now" }).click();
  await expect(page.getByText("Row-level results are only shown for cohorts of 5 or more patients.")).toBeVisible();
  await expect(page.getByText(patientName)).toHaveCount(0);

  const exported = await page.request.get(`${page.url()}/export`);
  expect(exported.status()).toBe(422);

  for (const path of ["/patients", "/queue", new URL(encounterUrl).pathname, "/audit"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(403);
  }
});

test("Every page is served with a nonce-based CSP, and nothing is blocked", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy|Refused to (execute|load|apply)/i.test(message.text())) violations.push(message.text());
  });
  await context.addCookies(await adminPage.context().cookies());
  for (const path of ["/login", "/today", new URL(encounterUrl).pathname, "/reports", "/analytics", "/billing", "/settings/catalog"]) {
    const response = await page.goto(path);
    const csp = response?.headers()["content-security-policy"] ?? "";
    expect(csp, path).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(csp, path).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp, path).toContain("frame-ancestors 'none'");
  }
  // The theme toggle (next-themes inline script + client JS) still works under the policy.
  await page.goto("/today");
  await page.getByRole("button", { name: "Toggle theme" }).click();
  expect(violations).toEqual([]);
  await context.close();
});
