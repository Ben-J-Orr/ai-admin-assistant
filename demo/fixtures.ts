// All data in the demo is fictional.

export const VENUE = "The Old Crown"

export const bookingMessages = [
  {
    id: "m1",
    sender: "Priya Shah",
    subject: "Christmas party enquiry",
    date: "02 Nov 2026, 10:14",
    body: "Hi! We'd love to book our team Christmas party for 18 people on Friday 18 December from 7pm. Could we have a private area? One guest has a severe nut allergy and two are vegan. One of our team uses a wheelchair, so step-free access is essential.",
    indexText: "",
  },
  {
    id: "m2",
    sender: VENUE,
    subject: "RE: Christmas party enquiry",
    date: "02 Nov 2026, 12:40",
    body: "Hi Priya, we'd be delighted to host you. The Garden Room is private, step-free and seats up to 24. We need a £180 deposit to secure it, with pre-orders and the balance due by 11 December.",
    indexText: "",
  },
  {
    id: "m3",
    sender: "Priya Shah",
    subject: "RE: Christmas party enquiry",
    date: "03 Nov 2026, 09:02",
    body: "Perfect, deposit paid! Is it OK if we bring a birthday cake for Sam? Also, could the vegan guests have the mushroom wellington?",
    indexText: "",
  },
  {
    id: "m4",
    sender: VENUE,
    subject: "RE: Christmas party enquiry",
    date: "03 Nov 2026, 11:30",
    body: "Deposit received, thank you. Of course you can bring a cake, we'll keep it in the fridge and bring it out after mains. The mushroom wellington is fully vegan.",
    indexText: "",
  },
]

export const bookingSummary = {
  bookingName: "Priya Shah: Team Christmas Party",
  bookingRef: "XMS-4821",
  date: "Fri 18 Dec 2026, 7:00pm",
  guests: 18,
  occasion: "Christmas party",
  criticalAlerts: ["SEVERE NUT ALLERGY: 1 guest; flag with kitchen", "Wheelchair user: step-free access essential"],
  actionItems: [
    "Chase pre-orders and balance by Fri 11 Dec",
    "Reserve the Garden Room (step-free, seats 24)",
    "Brief kitchen: 2× vegan mushroom wellington",
  ],
  dietaryRequirements: ["1× severe nut allergy", "2× vegan"],
  specialRequests: ["Private area", "Bringing a birthday cake for Sam: store in fridge, serve after mains"],
  financialDetails: ["£180 deposit: paid 03 Nov", "Balance due 11 Dec"],
  notes: "Friendly organiser, confirmed quickly. A good candidate for a drinks package upsell.",
}

export const reviews = [
  {
    id: "r1",
    reviewerName: "Hannah R.",
    starRating: 5,
    reviewContent: "Best Sunday roast we've had in ages. The beef was perfect and the staff couldn't have been friendlier. We'll be back!",
  },
  {
    id: "r2",
    reviewerName: "Tom B.",
    starRating: 4,
    reviewContent: "Lovely beer garden and a great pint. Service was a bit slow when it got busy on Saturday afternoon.",
  },
  {
    id: "r3",
    reviewerName: "Chris L.",
    starRating: 2,
    reviewContent: "We waited 40 minutes for our mains and nobody checked on us. Food was good when it arrived.",
  },
]

export const reviewReplies: Record<string, string> = {
  r1: "Hi Hannah, thank you so much! We're thrilled the roast hit the spot, and we'll pass your kind words on to the team. We can't wait to welcome you back for another Sunday soon.\n\nThe Old Crown Team",
  r2: "Hi Tom, thanks for the lovely feedback on the garden and the beer! Sorry for the wait on Saturday; we're adding an extra pair of hands at peak times so you're served faster next visit.\n\nThe Old Crown Team",
  r3: "Hi Chris, we're really sorry about the wait and that nobody checked in on you; that's not the service we aim for. We've shared this with the team, and we'd love the chance to make it right on your next visit.\n\nThe Old Crown Team",
}

export const emailBlocks = {
  blocks: [
    {
      headline: "FALL IN LOVE WITH DINNER",
      bodyText: "This Valentine's, treat someone special to three courses by candlelight for £45 per person, with a glass of fizz on arrival.",
      buttonText: "BOOK A TABLE",
      buttonUrl: "https://www.example.com/",
    },
    {
      headline: "PUDDING FOR TWO",
      bodyText: "Finish on our sharing chocolate fondant with salted caramel ice cream. Best enjoyed with two spoons.",
      buttonText: "SEE THE MENU",
      buttonUrl: "https://www.example.com/",
    },
  ],
}

const nextWeekday = (day: number, hour: number) => {
  const d = new Date()
  d.setDate(d.getDate() + ((day - d.getDay() + 7) % 7 || 7))
  d.setHours(hour, 0, 0, 0)
  return d
}
const iso = (d: Date, addHours = 0) => new Date(d.getTime() + addHours * 3600e3).toISOString()

export const wpEvents = () => {
  const quiz = nextWeekday(4, 20)
  const music = nextWeekday(5, 21)
  return {
    events: [
      {
        title: "Thursday Pub Quiz",
        description: "Six rounds of general knowledge, music and picture puzzles. Teams of up to six, with a bar tab for the winners. Free entry, booking recommended.",
        startDateTime: iso(quiz),
        endDateTime: iso(quiz, 2),
        tags: ["Food & Drink"],
        recurrenceType: "weekly",
        recurrenceDayOfWeek: "4",
      },
      {
        title: "Live Music Fridays",
        description: "Local acoustic acts every Friday night, from folk to soul. Grab a pint, settle in and enjoy the best of the local scene.",
        startDateTime: iso(music),
        endDateTime: iso(music, 3),
        tags: ["Parties"],
        recurrenceType: "weekly",
        recurrenceDayOfWeek: "5",
      },
    ],
  }
}
