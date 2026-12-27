# Incident Report: Packhorse Outage, 11 March 2026

Author: Nadia Pell, IT Lead. Published 16 March 2026. Shared with the whole company, because everyone felt it.

## Summary

On Wednesday 11 March, Packhorse was unavailable from 08:50 to 14:20, five and a half hours in total. Shops couldn't place orders on the website, support couldn't look anything up, and the warehouse couldn't print pick lists. 312 orders were delayed. All of them had shipped by the end of Friday 13 March. No data was lost.

## What happened

- 08:50: The first errors. Support reports that order pages are blank.
- 09:05: IT confirms that Packhorse is down and posts in #general.
- 09:40: We restart the database. It comes back for four minutes and stops again.
- 10:30: We find that the disk holding the database is completely full.
- 11:15: We start copying the database to a larger disk. This takes longer than we expected.
- 13:50: The copy finishes and we run checks.
- 14:20: Packhorse is back. The website follows a few minutes later.

## Why it happened

The disk filled up with old log files. A change we made on 19 February accidentally switched off the job that deletes them each night. The logs grew for three weeks until there was no room for the database to write.

We should have seen it coming. An alert for low disk space existed, but it was sent to the mailbox of someone who left last autumn.

## What went well

Dunmore Road switched to paper within 40 minutes, using the previous evening's stock report, and shipped 96 orders by hand. Support told the shops with urgent orders before those shops called us.

## What didn't go well

The first message to the company said it would be fixed "shortly", which we had no basis for. We didn't have a second copy of the database that we could switch to. And nobody outside IT knew who was leading the response.

## What we are changing

- Turn the clean-up job back on and check it every week. Done on 12 March. Owner: Nadia Pell.
- Send disk alerts to the whole IT team when a disk is 80% full. Done on 13 March. Owner: Nadia Pell.
- Write a one-page guide for running the warehouse on paper. Due 30 April. Owner: Greta Fennimore.
- Build a standby copy of Packhorse and prove that we can switch to it in under 30 minutes. Due 31 August. Owner: Nadia Pell.
- During an outage, name one person to give updates every 30 minutes. Starts now. Owner: Tobias Renwick.

## Questions

Come and find Nadia, or ask in #it-help.
