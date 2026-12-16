/* global __ENV */
import http from 'k6/http';
import { check, sleep } from 'k6';

/**
 * Grafana k6 Load Test Script — Attendify (100 to 500 Virtual Users)
 * Usage:
 *   BASE_URL=https://staging.example.com STUDENT_COOKIE="attendify_sid=..." k6 run tests/load/k6-500vu.js
 */
export const options = {
  stages: [
    { duration: '15s', target: 100 },
    { duration: '15s', target: 200 },
    { duration: '15s', target: 300 },
    { duration: '15s', target: 400 },
    { duration: '30s', target: 500 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1500', 'p(99)<2500'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:4173';
const STUDENT_COOKIE = __ENV.STUDENT_COOKIE || '';

export default function () {
  const headers = STUDENT_COOKIE ? { Cookie: STUDENT_COOKIE } : {};

  const health = http.get(`${BASE_URL}/api/health`);
  check(health, { 'health 200': (r) => r.status === 200 });

  if (STUDENT_COOKIE) {
    const overview = http.get(`${BASE_URL}/api/dashboard/student/overview`, { headers });
    check(overview, { 'student overview 200': (r) => r.status === 200 });

    const subjects = http.get(`${BASE_URL}/api/dashboard/student/subjects`, { headers });
    check(subjects, { 'student subjects 200': (r) => r.status === 200 });

    const timetable = http.get(`${BASE_URL}/api/dashboard/timetable`, { headers });
    check(timetable, { 'timetable 200': (r) => r.status === 200 });
  }

  sleep(0.5);
}
