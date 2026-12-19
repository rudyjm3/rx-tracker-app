import { useState } from 'react';

import { Card } from '@/components/ui/card';
import { Collapsible } from '@/components/ui/collapsible';
import { Screen } from '@/components/ui/screen';
import { ScreenTitle } from '@/components/ui/screen-title';
import { Text } from '@/components/ui/text';

const FAQS: { question: string; answer: string }[] = [
  {
    question: 'How do I add a medication?',
    answer:
      'Open Medications and tap + Add medication. Enter the name and dose, then set the schedule or choose As needed (PRN). Tap Next to review the remaining options and Create to finish. Use Save draft if you need to check a detail first.',
  },
  {
    question: 'How do I log a dose?',
    answer:
      'On the Dashboard, find the dose under Today’s schedule. Tap Take to record it or Skip to mark it skipped. If asked for the actual time, enter when you took it. For an as-needed medication, find it under As needed and tap Log dose.',
  },
  {
    question: 'How do I turn on reminders or snooze a dose?',
    answer:
      'Go to More → Settings and turn on Enable medication reminders. Allow notifications on your phone. If permission was denied, tap Open Settings. On the Dashboard, tap Snooze and choose a delay. Snoozing leaves the dose pending.',
  },
  {
    question: 'Why is a dose marked missed or late?',
    answer:
      'Open More → Settings. Mark dose late after defaults to 15 minutes. For an 8 AM dose, taking it at 8:20 AM counts as taken (T) and late (L). Mark dose missed after applies to required doses still pending and defaults to 60 minutes. Changing these settings can update past calendar counts.',
  },
  {
    question: 'How do I correct a dose I logged?',
    answer:
      'Open Calendar → View history. Choose a date range and filter by medication to find the entry. Tap Edit, correct the details and tap Save. For a taken dose, you can change Time taken without logging a second dose.',
  },
  {
    question: 'How do I log several medications together?',
    answer:
      'Open Medications → Manage groups → + Add Group. Name the group, set its scheduled time, select the medications and tap Create. On the Dashboard, use Take All only if you took every dose shown. Otherwise, expand the group to log individual doses.',
  },
  {
    question: 'How do I log a refill or correct my supply?',
    answer:
      'Turn on Track inventory / supply when adding or editing a medication. Logging a taken dose reduces your count. For a refill of the same strength, open the medication and tap Log Refill. Enter only the amount added. If you recount your supply, use Adjust Quantity and enter the total you have now.',
  },
  {
    question: 'How do I record a new prescribed dose or strength?',
    answer:
      'Open the medication and tap Update Prescribed Dose. Enter the dose and set Starts on. If prompted, choose Same pills to keep the current record or New bottle or strength for a linked record with its own supply and refills. Some forms go straight to a new record. Review the start date and quantity, then create it and check when the old medication should end.',
  },
  {
    question: 'How do I record stopping or restarting a medication?',
    answer:
      'Open the medication, tap Discontinue and select the last day you took it. If later doses appear, review each one before saving. To restart, open Medications → Inactive, select the medication and tap Resume. Choose the first day you took it again. To correct a date, look for Edit date under Dose & Status History.',
  },
  {
    question: 'What does adherence mean?',
    answer:
      'Adherence is the percentage of required doses you took. For example, if you took eight doses, skipped one and missed one, your adherence is 80%. Late doses count as taken. Pending and optional doses stay out of the calculation.',
  },
  {
    question: 'Can I track pain or mood without taking a dose?',
    answer:
      'Yes. Open More → Pain Tracking or Mood & Wellbeing. Under Log how you feel, choose what to record, select a level and tap Save entry. Choose Independent to see readings without a medication.',
  },
  {
    question: 'How do I compare pain and mood or print a report?',
    answer:
      'In Pain Tracking or Mood & Wellbeing, choose Compare, a medication filter and a date range. Tap a day to see its readings, then tap a point to find its comments. View more expands the history beyond 10 entries. Open the report to print or share the entire period or the selected day. Review comments and tags before sharing.',
  },
  {
    question: 'Where do I record side effects or notes?',
    answer:
      'Open Medications and select the medication. Tap Side Effects to record what happened, when it happened and how severe it was. Use Notes for other observations or questions for your next appointment.',
  },
  {
    question: 'How do I manage medications for a family member?',
    answer:
      'Go to More → Settings → Manage Family → Add Family Member. Use the profile menu at the top of the screen to switch between people. Each person has a separate medication list, schedule and history. Check the selected profile before logging a dose or sharing a report.',
  },
  {
    question: 'How do I share a report with my doctor?',
    answer:
      'Open Export and choose a Reporting Period. Under Doctor Visit Report, select the medications and decide whether to include pain and mood tracking. Tap Generate & Share PDF. Check the recipient before sending the report because it contains personal health information.',
  },
];

export default function HelpScreen() {
  const [openQuestion, setOpenQuestion] = useState<string | null>(null);

  return (
    <Screen contentClassName="pt-4">
      <ScreenTitle>Help & FAQ</ScreenTitle>
      <Text muted className="text-sm">
        Tap a question to see the steps.
      </Text>

      <Card flat className="gap-2">
        {FAQS.map((faq) => {
          const open = openQuestion === faq.question;
          return (
            <Collapsible
              key={faq.question}
              title={faq.question}
              open={open}
              onToggle={() => setOpenQuestion(open ? null : faq.question)}>
              <Text muted className="text-sm leading-5">
                {faq.answer}
              </Text>
            </Collapsible>
          );
        })}
      </Card>

      <Text muted className="text-xs">
        RxTracker helps you keep records. Ask your doctor or pharmacist about treatment changes or what to do
        if you miss a dose.
      </Text>
    </Screen>
  );
}
