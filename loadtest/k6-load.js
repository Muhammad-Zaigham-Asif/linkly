// k6 load test used to demonstrate scale-out and scale-in (requirement 5).
//   k6 run -e BASE_URL=http://<alb-dns> loadtest/k6-load.js
// or without installing k6:  scripts/load-test.sh http://<alb-dns>
//
// The ramp pushes ALBRequestCountPerTarget on the backend target group well above
// the target-tracking value (600 req/target/min), so the ASG scales out; once the
// test stops, traffic drops and the ASG scales back in to the minimum of 2.
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');

export const options = {
  scenarios: {
    ramp: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '2m', target: 25 },
        { duration: '12m', target: 25 },
        { duration: '1m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.02'],
    http_req_duration: ['p(95)<1500'],
  },
};

export default function () {
  const created = http.post(
    `${BASE_URL}/api/links`,
    JSON.stringify({ url: `https://example.com/load/${__VU}/${__ITER}` }),
    { headers: { 'Content-Type': 'application/json' }, tags: { name: 'create' } },
  );
  check(created, { 'create 201': (r) => r.status === 201 });

  if (created.status === 201) {
    const { code } = created.json();
    const redirect = http.get(`${BASE_URL}/r/${code}`, { redirects: 0, tags: { name: 'redirect' } });
    check(redirect, { 'redirect 302': (r) => r.status === 302 });
  }

  const list = http.get(`${BASE_URL}/api/links?limit=10`, { tags: { name: 'list' } });
  check(list, { 'list 200': (r) => r.status === 200 });

  sleep(0.5);
}
