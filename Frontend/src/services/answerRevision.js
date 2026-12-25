// Order overlapping requests, including pagehide keepalive and the next page.
let last = 0;
export const nextAnswerRevision = () => {
  last = Math.max(last + 1, Date.now() * 1000);
  return last;
};
