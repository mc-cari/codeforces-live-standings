type JudgedSubmission = {
  relativeTimeSeconds: number;
  author: { participantType: string };
  verdict?: string;
};

export const isContestSubmission = (submission: JudgedSubmission, duration: number) =>
  submission.author.participantType !== 'PRACTICE'
  && submission.relativeTimeSeconds >= 0 && submission.relativeTimeSeconds <= duration;

export const isPendingJudgment = (submission: Pick<JudgedSubmission, 'verdict'>) =>
  !submission.verdict || submission.verdict === 'SUBMITTED' || submission.verdict === 'TESTING';

export const hasPendingContestJudging = (submissions: JudgedSubmission[], duration: number) =>
  submissions.some((submission) => isContestSubmission(submission, duration) && isPendingJudgment(submission));
