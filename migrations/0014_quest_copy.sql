-- Clarify that the 100-message milestone is a cumulative pair achievement,
-- not a daily quest that would require a date-keyed progress model.
UPDATE quests
SET title = 'Сто сообщений вместе',
    description = 'Наберите 100 засчитанных сообщений вместе.'
WHERE quest_id = 'daily_hello';
