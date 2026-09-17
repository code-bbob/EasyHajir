'use client';

import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import Link from 'next/link';
import {
  Clock,
  Users,
  CalendarDays,
  Wallet,
  BarChart3,
  Shield,
  Building2,
  Globe,
  Check,
  Zap,
  Fingerprint,
  FileText,
  Headphones,
  ArrowRight,
} from 'lucide-react';

const features = [
  {
    icon: <Clock className="h-6 w-6" />,
    title: 'Real-Time Attendance',
    description:
      'Live attendance tracking via biometric device integration with instant dashboard updates using Server-Sent Events.',
    color: 'text-blue-600 dark:text-blue-400',
    bg: 'bg-blue-50 dark:bg-blue-500/10',
  },
  {
    icon: <Users className="h-6 w-6" />,
    title: 'Employee Management',
    description:
      'Complete staff directory, individual profiles, and streamlined employee onboarding across departments.',
    color: 'text-emerald-600 dark:text-emerald-400',
    bg: 'bg-emerald-50 dark:bg-emerald-500/10',
  },
  {
    icon: <CalendarDays className="h-6 w-6" />,
    title: 'Leave Management',
    description:
      'Flexible leave requests, customizable leave types, and automated balance tracking for your team.',
    color: 'text-violet-600 dark:text-violet-400',
    bg: 'bg-violet-50 dark:bg-violet-500/10',
  },
  {
    icon: <Wallet className="h-6 w-6" />,
    title: 'Payroll',
    description:
      'Simplified payroll processing with both admin oversight and employee self-service views.',
    color: 'text-amber-600 dark:text-amber-400',
    bg: 'bg-amber-50 dark:bg-amber-500/10',
  },
  {
    icon: <BarChart3 className="h-6 w-6" />,
    title: 'Attendance Reports',
    description:
      'Detailed analytics including late arrivals, early departures, monthly summaries, and exportable reports.',
    color: 'text-rose-600 dark:text-rose-400',
    bg: 'bg-rose-50 dark:bg-rose-500/10',
  },
  {
    icon: <Globe className="h-6 w-6" />,
    title: 'Nepali Calendar Support',
    description:
      'Full BS (Bikram Sambat) and AD dual calendar system with seamless date conversion built in.',
    color: 'text-ochre',
    bg: 'bg-[#EFE2C4] dark:bg-ochre/10',
  },
  {
    icon: <Shield className="h-6 w-6" />,
    title: 'Role-Based Access',
    description:
      'Secure admin and employee views with granular permissions to keep sensitive data protected.',
    color: 'text-sky-600 dark:text-sky-400',
    bg: 'bg-sky-50 dark:bg-sky-500/10',
  },
  {
    icon: <Building2 className="h-6 w-6" />,
    title: 'Branch & Department Filtering',
    description:
      'Enterprise-level hierarchy with branch and department filtering for large, multi-location organizations.',
    color: 'text-indigo-600 dark:text-indigo-400',
    bg: 'bg-indigo-50 dark:bg-indigo-500/10',
  },
];

const plans = [  {
    name: 'Basic',
    price: '6,000',
    period: '/year',
    description: 'Everything you need to get started with attendance management.',
    features: [
      'Real-time attendance dashboard',
      'Employee directory & profiles',
      'Leave request management',
      'Basic attendance reports',
      'Nepali calendar support',
      'Email support',
    ],
    highlighted: false,
  },
  {
    name: 'Advanced',
    price: '12,000',
    period: '/year',
    subtext: 'Up to 15 users included',
    extraCost: '+ Rs. 75 / user / month after that',
    description:
      'For growing teams that need more power, more users, and advanced reporting.',
    features: [
      'Everything in Basic',
      'Up to 15 users included',
      'Advanced attendance reports & analytics',
      'Payroll management',
      'Multi-branch support',
      'Department-level filtering',
      'Priority support',
      'Rs. 75 / user / month for additional users',
    ],
    highlighted: true,
  },
];

const screenshots = [
  {
    src: '/EasyHajir-Dashboard.png',
    path: '/dashboard',
    title: 'Live Overview Dashboard',
    description:
      'Real-time presence at a glance — who is in, who is absent, and how the whole team is doing, updated instantly.',
  },
  {
    src: '/EasyHajir-Dashboard-2.png',
    path: '/dashboard',
    title: 'Workforce Analytics',
    description:
      'Key performance metrics and trends across present, absent, and leave counts with a fully customizable view.',
  },
  {
    src: '/EasyHajir-DailyAttendance.png',
    path: '/attendance',
    title: 'Daily Attendance',
    description:
      'A day-by-day breakdown of check-ins, check-outs, and worked hours for every employee on your team.',
  },
  {
    src: '/EasyHajir-LateArrivals.png',
    path: '/attendance/reports/late-arrivals',
    title: 'Late Arrivals Report',
    description:
      'Spot punctuality issues at a glance with a detailed late-arrival report for the whole organization.',
  },
  {
    src: '/EasyHajir-EarlyDepartures.png',
    path: '/attendance/reports/early-departures',
    title: 'Early Departures Report',
    description:
      'Keep track of staff who leave before the end of their shift and address attendance gaps early.',
  },
  {
    src: '/EasyHajir-MonthlySummary.png',
    path: '/attendance/reports/monthly-summary',
    title: 'Monthly Summary',
    description:
      'A clean, consolidated monthly overview of attendance performance across every department.',
  },
  {
    src: '/EasyHajir-DetailedMonthly.png',
    path: '/attendance/reports/monthly-summary-detailed',
    title: 'Detailed Monthly Report',
    description:
      'Drill into the full detail of each employee\u2019s monthly attendance with exportable, report-ready data.',
  },
  {
    src: '/EasyHajir-Staff.png',
    path: '/staff',
    title: 'Employee Directory',
    description:
      'Manage your entire workforce — profiles, departments, and contact details in one organized directory.',
  },
  {
    src: '/EasyHajir-Leave.png',
    path: '/leave',
    title: 'Leave Management',
    description:
      'Submit, review, and approve leave requests with automatic balance tracking for every team member.',
  },
];

export default function AboutPage() {
  const [activeShot, setActiveShot] = useState(0);
  return (
    <div className="flex-1 w-full">
      {/* Hero */}
      <section className="relative overflow-hidden px-4 sm:px-6 lg:px-10 py-20 lg:py-28">
        <div className="absolute inset-0 bg-gradient-to-br from-[#1B1712] via-[#2A2418] to-[#1B1712]" />
        <div className="absolute inset-0 opacity-10">
          <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-ochre rounded-full blur-[128px]" />
          <div className="absolute bottom-1/4 right-1/4 w-64 h-64 bg-amber-400 rounded-full blur-[96px]" />
        </div>
        <div className="relative max-w-4xl mx-auto text-center">
          <Badge className="bg-ochre/20 text-ochre border-ochre/30 mb-6 px-4 py-1.5 text-sm">
            Human Resources, made effortless
          </Badge>
          <h1 className="font-heading text-4xl sm:text-5xl lg:text-6xl font-semibold text-white leading-tight mb-6">
            Welcome to{' '}
            <span className="text-ochre">EasyHajir</span>
          </h1>
          <p className="text-lg sm:text-xl text-white/70 max-w-2xl mx-auto leading-relaxed">
            A modern HR and workforce management platform built for enterprises
            in Nepal. Track attendance, manage leaves, run payroll, and gain
            real-time insights — all from a single dashboard.
          </p>
          <div className="flex items-center justify-center gap-4 mt-10">
            <Link href="/login">
              <Button className="bg-ochre hover:bg-ochre/90 text-white px-8 py-6 text-base font-medium">
                Get Started <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </Link>
            <a href="#features">
              <Button
                variant="outline"
                className="border-white/20 text-black hover:bg-white/10 px-8 py-6 text-base font-medium"
              >
                Learn More
              </Button>
            </a>
          </div>
        </div>
      </section>

        {/* Screenshots */}
        <section id="screenshots" className="px-4 sm:px-6 lg:px-10 pt-10 ">
          <div className="max-w-6xl mx-auto">
            <div className="text-center mb-6">
              <Badge variant="outline" className="text-ochre border-ochre/30 mb-4">
                Product Tour
              </Badge>
              <h2 className="font-heading text-3xl sm:text-4xl font-semibold text-ink mb-4">
                See EasyHajir in Action
              </h2>
              <p className="text-muted max-w-2xl mx-auto text-lg">
                A first look at the clean, real-time dashboards and reports that
                keep your workforce on track every single day.
              </p>
            </div>

            {/* App window mockup */}
            <div className="bg-[#17130F] border border-ink/60 rounded-3xl shadow-2xl overflow-hidden">
              {/* Window chrome */}
              <div className="flex items-center justify-between px-5 py-3 bg-[#221C16] border-b border-white/5">
                <div className="flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-full bg-[#8C3F30]" />
                  <span className="h-3 w-3 rounded-full bg-ochre" />
                  <span className="h-3 w-3 rounded-full bg-[#3A6B52]" />
                </div>
                <span className="text-xs text-white/50 font-mono hidden sm:block">
                  app.easyhajir.com{screenshots[activeShot].path}
                </span>
                <span className="flex items-center gap-2 text-[11px] text-white/60">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                  Live
                </span>
              </div>

              <div className="flex flex-col lg:flex-row">
                {/* Tab rail */}
                <div className="lg:w-56 shrink-0 lg:border-r border-white/5 bg-[#1B1712] lg:max-h-[640px] lg:overflow-y-auto">
                  <div className="flex lg:flex-col overflow-x-auto">
                    {screenshots.map((shot, i) => (
                      <button
                        key={shot.src}
                        onClick={() => setActiveShot(i)}
                        className={`flex items-center gap-3 px-4 py-3 text-left whitespace-nowrap border-b border-white/5 transition-colors flex-1 lg:flex-none ${
                          i === activeShot
                            ? 'bg-ochre/15 text-ochre border-l-2 border-l-ochre'
                            : 'text-white/60 hover:bg-white/5 hover:text-white border-l-2 border-l-transparent'
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            i === activeShot ? 'bg-ochre' : 'bg-white/20'
                          }`}
                        />
                        <span className="text-sm font-medium">{shot.title}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Screenshot panel */}
                <div className="flex-1 min-w-0 p-4 sm:p-6">
                  <div className="rounded-xl overflow-hidden bg-black/30 ring-1 ring-white/10">
                    <img
                      key={activeShot}
                      src={screenshots[activeShot].src}
                      alt={screenshots[activeShot].title}
                      className="w-full h-auto"
                    />
                  </div>
                  <div className="flex items-start justify-between gap-4 mt-4 px-1">
                    <div>
                      <h3 className="font-heading text-xl font-semibold text-white">
                        {screenshots[activeShot].title}
                      </h3>
                      <p className="text-white/60 text-sm mt-1 max-w-xl leading-relaxed">
                        {screenshots[activeShot].description}
                      </p>
                    </div>
                    {/* Dots */}
                    <div className="hidden sm:flex items-center gap-1.5 pt-2">
                      {screenshots.map((_, i) => (
                        <button
                          key={i}
                          onClick={() => setActiveShot(i)}
                          aria-label={`Go to ${screenshots[i].title}`}
                          className={`h-2 rounded-full transition-all ${
                            i === activeShot ? 'w-6 bg-ochre' : 'w-2 bg-white/20 hover:bg-white/40'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
        
      <Separator className="bg-line" />

      {/* What We Do */}
      <section className="px-4 sm:px-6 lg:px-10 py-20">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-16">
            <Badge variant="outline" className="text-ochre border-ochre/30 mb-4">
              What We Do
            </Badge>
            <h2 className="font-heading text-3xl sm:text-4xl font-semibold text-ink mb-4">
              Simplifying HR for Nepali Enterprises
            </h2>
            <p className="text-muted max-w-2xl mx-auto text-lg">
              EasyHajir brings together attendance tracking, employee management,
              leave administration, and payroll processing into one intuitive
              platform — designed with Nepal&apos;s business needs in mind.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-card border border-line rounded-xl p-8 text-center">
              <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-ochre/10 text-ochre mb-5">
                <Fingerprint className="h-7 w-7" />
              </div>
              <h3 className="font-heading text-xl font-semibold text-ink mb-3">
                Biometric Integration
              </h3>
              <p className="text-muted leading-relaxed">
                Seamlessly connect with ZKTeco biometric devices for
                tamper-proof, real-time attendance capture.
              </p>
            </div>

            <div className="bg-card border border-line rounded-xl p-8 text-center">
              <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-600 mb-5">
                <Zap className="h-7 w-7" />
              </div>
              <h3 className="font-heading text-xl font-semibold text-ink mb-3">
                Live Dashboards
              </h3>
              <p className="text-muted leading-relaxed">
                Watch your workforce in real-time with instant updates via
                Server-Sent Events — no page refreshes needed.
              </p>
            </div>

            <div className="bg-card border border-line rounded-xl p-8 text-center">
              <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-violet-500/10 text-violet-600 mb-5">
                <FileText className="h-7 w-7" />
              </div>
              <h3 className="font-heading text-xl font-semibold text-ink mb-3">
                Actionable Reports
              </h3>
              <p className="text-muted leading-relaxed">
                Generate detailed reports on late arrivals, early departures,
                monthly summaries, and export them with one click.
              </p>
            </div>
          </div>
        </div>
      </section>

      <Separator className="bg-line" />

      {/* Features */}
      <section id="features" className="px-4 sm:px-6 lg:px-10 py-20">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-16">
            <Badge variant="outline" className="text-ochre border-ochre/30 mb-4">
              Features
            </Badge>
            <h2 className="font-heading text-3xl sm:text-4xl font-semibold text-ink mb-4">
              Everything You Need to Manage Your Team
            </h2>
            <p className="text-muted max-w-2xl mx-auto text-lg">
              From clock-in to payroll, EasyHajir covers every aspect of workforce
              management.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {features.map((feature) => (
              <div
                key={feature.title}
                className="bg-card border border-line rounded-xl p-6 hover:shadow-md transition-shadow"
              >
                <div
                  className={`inline-flex items-center justify-center w-12 h-12 rounded-xl ${feature.bg} ${feature.color} mb-4`}
                >
                  {feature.icon}
                </div>
                <h3 className="font-heading text-lg font-semibold text-ink mb-2">
                  {feature.title}
                </h3>
                <p className="text-muted text-sm leading-relaxed">
                  {feature.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>



      <Separator className="bg-line" />

      {/* Pricing */}
      <section id="pricing" className="px-4 sm:px-6 lg:px-10 py-20">
        <div className="max-w-4xl mx-auto">
          <div className="text-center mb-16">
            <Badge variant="outline" className="text-ochre border-ochre/30 mb-4">
              Pricing
            </Badge>
            <h2 className="font-heading text-3xl sm:text-4xl font-semibold text-ink mb-4">
              Simple, Transparent Pricing
            </h2>
            <p className="text-muted max-w-xl mx-auto text-lg">
              No hidden fees. No surprises. Pick the plan that fits your team.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {plans.map((plan) => (
              <Card
                key={plan.name}
                className={`relative border-line rounded-2xl overflow-hidden ${
                  plan.highlighted
                    ? 'border-2 border-ochre shadow-lg shadow-ochre/10'
                    : ''
                }`}
              >
                {plan.highlighted && (
                  <div className="bg-ochre text-white text-xs font-medium text-center py-1.5 uppercase tracking-wider">
                    Most Popular
                  </div>
                )}
                <CardHeader className="pb-4 pt-6 px-8">
                  <CardTitle className="text-xl font-heading text-ink">
                    {plan.name}
                  </CardTitle>
                  <div className="flex items-baseline gap-1 mt-3">
                    <span className="text-sm font-medium text-muted">Rs.</span>
                    <span className="text-4xl font-bold text-ink font-mono">
                      {plan.price}
                    </span>
                    <span className="text-muted text-sm">{plan.period}</span>
                  </div>
                  {plan.subtext && (
                    <p className="text-sm text-ochre font-medium mt-1">
                      {plan.subtext}
                    </p>
                  )}
                  {plan.extraCost && (
                    <p className="text-xs text-muted mt-0.5">
                      {plan.extraCost}
                    </p>
                  )}
                  <p className="text-muted text-sm mt-3">{plan.description}</p>
                </CardHeader>
                <CardContent className="px-8 pb-8">
                  <ul className="space-y-3">
                    {plan.features.map((feature) => (
                      <li key={feature} className="flex items-start gap-3 text-sm">
                        <Check className="h-4 w-4 text-ochre mt-0.5 shrink-0" />
                        <span className="text-ink">{feature}</span>
                      </li>
                    ))}
                  </ul>
                  <Link href="/login" className="block mt-8">
                    <Button
                      className={`w-full py-5 text-base font-medium ${
                        plan.highlighted
                          ? 'bg-ochre hover:bg-ochre/90 text-white'
                          : 'bg-ink text-card hover:bg-ink/90'
                      }`}
                    >
                      Get Started
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <Separator className="bg-line" />

      {/* CTA */}
      <section className="px-4 sm:px-6 lg:px-10 py-20">
        <div className="max-w-3xl mx-auto text-center">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-ochre/10 text-ochre mb-6">
            <Headphones className="h-8 w-8" />
          </div>
          <h2 className="font-heading text-3xl sm:text-4xl font-semibold text-ink mb-4">
            Ready to Get Started?
          </h2>
          <p className="text-muted text-lg max-w-xl mx-auto mb-8">
            Join enterprises across Nepal that trust EasyHajir to manage their
            workforce. Get up and running in minutes.
          </p>
          <Link href="/login">
            <Button className="bg-ochre hover:bg-ochre/90 text-white px-10 py-6 text-base font-medium">
              Start Now <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          </Link>
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-[#1B1712] px-4 sm:px-6 lg:px-10 py-10">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="font-heading text-xl font-semibold text-white">
              Ezi<span className="text-ochre">HR</span>
            </span>
          </div>
          <p className="text-white/40 text-sm">
            &copy; {new Date().getFullYear()} EasyHajir. All rights reserved.
          </p>
        </div>
      </footer>
    </div>
  );
}
