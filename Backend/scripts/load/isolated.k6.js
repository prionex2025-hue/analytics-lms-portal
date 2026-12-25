import http from "k6/http";
import { check, sleep } from "k6";
import { Trend, Counter } from "k6/metrics";

const count = Number(__ENV.LMS_VUS);
const origin = __ENV.LMS_ORIGIN;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw new Error("Loopback only");
const test = "/tests/" + __ENV.LMS_TEST;
const grades = new Counter("correct_final_grades");
const timings = {};
for (const route of ["login", "refresh", "start", "answer", "heartbeat", "session", "submit", "report"]) {
  timings[route] = new Trend("lms_" + route, true);
}
export const options = {
  scenarios: {
    students: { executor: "per-vu-iterations", vus: count, iterations: 1, maxDuration: "5m" },
    administrators: { executor: "per-vu-iterations", vus: 2, iterations: 1, exec: "admin", maxDuration: "5m" },
  },
  maxRedirects: 0,
  summaryTrendStats: ["avg", "p(95)", "p(99)", "max"],
  thresholds: { checks: ["rate==1"], http_req_failed: ["rate==0"], correct_final_grades: ["count==" + count] },
};
let access;
function call(route, path, data) {
  const headers = { "Content-Type": "application/json", Origin: origin };
  if (access) headers.Authorization = "Bearer " + access;
  const response = http.request(data ? "POST" : "GET", origin + "/api" + path, data ? JSON.stringify(data) : null,
    { headers, tags: { name: route }, timeout: "45s" });
  if (timings[route]) timings[route].add(response.timings.duration);
  if (!check(response, { [route + " accepted"]: (r) => r.status >= 200 && r.status < 300 })) {
    throw new Error(route + " HTTP " + response.status);
  }
  return response.json();
}
export function admin() {
  const email = "admin" + (__VU % 2) + "@example.invalid";
  access = call("adminLogin", "/college-admin/auth/login", { email, password: __ENV.LMS_FIXTURE }).accessToken;
  sleep(0.8);
  call("report", "/college-admin/reports/generate", { type: "COMPREHENSIVE", filters: { testId: __ENV.LMS_TEST } });
}
export default function () {
  const identifier = "student" + __VU + "@example.invalid";
  access = call("login", "/auth/login", { identifier, password: __ENV.LMS_FIXTURE }).accessToken;
  access = call("refresh", "/auth/refresh", {}).accessToken;
  call("agree", test + "/agree", { agreed: true });
  const start = call("start", test + "/start", { agreedToInstructions: true });
  const submissionId = start.submission.id;
  check(start, { "questions sanitized": (v) => v.questions.length === 4 && v.questions.every((q) => !("correctOption" in q)) });
  for (const q of start.questions) {
    call("answer", test + "/answer", { submissionId, questionId: q.id, selectedOption: "B", revision: Date.now() });
    sleep(0.12);
  }
  call("heartbeat", test + "/heartbeat", { submissionId });
  if (__VU % 4 === 0) sleep(0.7);
  call("session", test + "/session");
  const result = call("submit", test + "/submit", { submissionId });
  const duplicate = call("duplicate", test + "/submit", { submissionId });
  const ok = check(result, { "four answers graded once": (v) => v.submission.score === 4 &&
    duplicate.alreadySubmitted === true && duplicate.submission.score === 4 });
  grades.add(ok ? 1 : 0);
}
