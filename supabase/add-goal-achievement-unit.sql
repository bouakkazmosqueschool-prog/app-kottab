begin;

set local lock_timeout = '3s';

alter table public.goals
  add column if not exists achieved_unit text
    check (achieved_unit in ('aya', 'thumn', 'rub', 'nisf', 'hizb'));

notify pgrst, 'reload schema';
commit;
