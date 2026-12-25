/**
 * Regression test for the reported two-student analytics scenario:
 *   Student 001: answers 4 and 9 => 2/2, 100%
 *   Student 002: answers 4 and 6 => 1/2, 50%
 * Expected: average 75%, pass rate 100% (@40%), Q1 accuracy 100%,
 *           Q2 accuracy 50%, Q1 top distractor None, topic accuracy 75%.
 */
const { isQuestionCorrect, scoreSubmissionData } = require("../../services/test.service");
const { computeItemAnalysis } = require("../../services/item-analysis.service");
const { scoreStatsOf, participationRateOf } = require("../../services/report-metrics.service");

const questions = [
  {
    id: "q1",
    order: 1,
    prompt: "Question 1",
    type: "MCQ",
    options: ["4", "5", "6", "9"],
    correctOption: "4",
    marks: 1,
    topic: "Algebra",
  },
  {
    id: "q2",
    order: 2,
    prompt: "Question 2",
    type: "MCQ",
    options: ["4", "5", "6", "9"],
    correctOption: "9",
    marks: 1,
    topic: "Algebra",
  },
];

const test = { id: "test-1", questions, totalMarks: 2 };

const answersFor = (submissionId, selectedOptions) =>
  selectedOptions.map((selectedOption, index) => ({
    submissionId,
    questionId: questions[index].id,
    selectedOption,
    isCorrect: isQuestionCorrect(questions[index], { selectedOption }),
    timeSpentSeconds: 30,
    markedForReview: false,
  }));

describe("two-student analytics scenario", () => {
  const student1Answers = answersFor("s1", ["4", "9"]);
  const student2Answers = answersFor("s2", ["4", "6"]);
  const allAnswers = [...student1Answers, ...student2Answers];
  const submissions = [
    { id: "s1", scorePercent: 100, score: 2 },
    { id: "s2", scorePercent: 50, score: 1 },
  ];

  it("scores Student 001 as 2/2 (100%) and Student 002 as 1/2 (50%)", () => {
    const s1 = scoreSubmissionData(test, student1Answers);
    const s2 = scoreSubmissionData(test, student2Answers);
    expect(s1).toMatchObject({ score: 2, accuracy: 100, completion: 100 });
    expect(s2).toMatchObject({ score: 1, accuracy: 50, completion: 100 });
  });

  it("computes aggregate average 75%, pass rate 100% and 100% participation", () => {
    const stats = scoreStatsOf([100, 50]);
    expect(stats.average).toBe(75);
    expect(stats.passRate).toBe(100);
    expect(stats.highest).toBe(100);
    expect(stats.lowest).toBe(50);
    expect(participationRateOf({ attempted: 2, assigned: 2 })).toBe(100);
  });

  it("computes question accuracies 100% and 50%, with no fabricated distractor on Q1", () => {
    const { items } = computeItemAnalysis({ questions, submissions, answers: allAnswers });
    expect(items[0].attempts).toBe(2);
    expect(items[0].correct).toBe(2);
    expect(items[0].difficulty).toBe(1);
    expect(items[0].topDistractor).toBeNull();

    expect(items[1].attempts).toBe(2);
    expect(items[1].correct).toBe(1);
    expect(items[1].difficulty).toBe(0.5);
    expect(items[1].topDistractor).toBe("6");
  });

  it("computes topic performance and strongest topic from real correctness", () => {
    const byTopic = new Map();
    allAnswers.forEach((answer) => {
      const question = questions.find((q) => q.id === answer.questionId);
      const entry = byTopic.get(question.topic) || { topic: question.topic, total: 0, correct: 0 };
      entry.total += 1;
      entry.correct += answer.isCorrect ? 1 : 0;
      byTopic.set(question.topic, entry);
    });
    const topics = [...byTopic.values()].map((entry) => ({
      ...entry,
      scorePercent: (entry.correct / entry.total) * 100,
    }));
    expect(topics).toEqual([{ topic: "Algebra", total: 4, correct: 3, scorePercent: 75 }]);
    expect(topics.sort((a, b) => b.scorePercent - a.scorePercent)[0].topic).toBe("Algebra");
  });

  it("handles zero attempts and missing metadata without fabricating values", () => {
    const { items, summary } = computeItemAnalysis({ questions, submissions: [], answers: [] });
    expect(items.every((item) => item.topDistractor === null && item.difficulty === null && item.difficultyLabel === "NO_DATA")).toBe(true);
    expect(summary.analysedQuestions).toBe(0);
    expect(summary.averageDifficulty).toBeNull();
    expect(scoreStatsOf([])).toMatchObject({ sampleSize: 0, average: null, passRate: null });
    expect(participationRateOf({ attempted: 0, assigned: 0 })).toBeNull();
  });
});
